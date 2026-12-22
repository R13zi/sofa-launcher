//! Capas: cache local e download pelo SteamGridDB.

use crate::library::{data_dir, GameView, Store};
use crate::providers::emulator::clean_title;
use crate::providers::{Game, Launch};
use crate::{titles, AppState};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter};

const API: &str = "https://www.steamgriddb.com/api/v2";
const MAX_IMAGE_BYTES: u64 = 20 * 1024 * 1024;

fn art_dir() -> PathBuf {
    data_dir().join("art")
}

/// IDs de emulador contêm caminhos, então o nome do arquivo usa um hash estável.
pub fn file_stem(game_id: &str) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in game_id.bytes() {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{hash:016x}")
}

fn cached_file(game_id: &str, suffix: &str) -> Option<String> {
    let stem = file_stem(game_id);
    ["jpg", "png", "webp"]
        .iter()
        .map(|ext| art_dir().join(format!("{stem}{suffix}.{ext}")))
        .find(|p| p.exists())
        .map(|p| p.to_string_lossy().into_owned())
}

pub fn cached(game_id: &str) -> Option<String> {
    cached_file(game_id, "")
}

const HERO_SUFFIX: &str = "-hero";

/// Banner baixado: fica ao lado da capa, com outro nome.
pub fn cached_hero(game_id: &str) -> Option<String> {
    cached_file(game_id, HERO_SUFFIX)
}

/// Capa quadrada baixada, para os blocos da tela inicial.
const SQUARE_SUFFIX: &str = "-square";

/// Pasta da biblioteca com as capas importadas de `sofa\dump\capas`.
pub const COVERS_DIR: &str = "capas";

pub fn is_cover_image(path: &Path) -> bool {
    let ext = path.extension().map(|x| x.to_string_lossy().to_lowercase()).unwrap_or_default();
    matches!(ext.as_str(), "jpg" | "jpeg" | "png" | "webp")
}

/// Forma de comparar nomes: ignora maiúsculas, acentos, tags como "(USA)" e símbolos.
/// O Windows não aceita `:` em nomes de arquivo, então "Batman™: Arkham" precisa casar com "Batman Arkham".
pub fn cover_key(title: &str) -> String {
    clean_title(title)
        .to_lowercase()
        .chars()
        .map(|c| match c {
            'á' | 'à' | 'â' | 'ã' | 'ä' => 'a',
            'é' | 'è' | 'ê' | 'ë' => 'e',
            'í' | 'ì' | 'î' | 'ï' => 'i',
            'ó' | 'ò' | 'ô' | 'õ' | 'ö' => 'o',
            'ú' | 'ù' | 'û' | 'ü' => 'u',
            'ç' => 'c',
            'ñ' => 'n',
            other => other,
        })
        .filter(|c| c.is_alphanumeric())
        .collect()
}

fn images_in(dir: &Path) -> Vec<PathBuf> {
    fn collect(dir: &Path, out: &mut Vec<PathBuf>) {
        let Ok(entries) = std::fs::read_dir(dir) else { return };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                collect(&entry.path(), out);
            } else if is_cover_image(&entry.path()) {
                out.push(entry.path());
            }
        }
    }
    let mut images = vec![];
    collect(dir, &mut images);
    images.sort();
    images
}

fn stem_is(path: &Path, names: &[&str]) -> bool {
    let stem = path.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    names.contains(&stem.as_str())
}

const BANNER_NAMES: &[&str] = &["banner", "hero"];
const COVER_NAMES: &[&str] = &["capa", "cover"];

/// Escolhe a capa de uma pasta: a chamada capa ou cover, senão a primeira em ordem alfabética.
/// Um banner nunca vira capa, nem sozinho na pasta.
pub fn best_cover_in(dir: &Path) -> Option<PathBuf> {
    let mut images: Vec<PathBuf> = images_in(dir).into_iter().filter(|p| !stem_is(p, BANNER_NAMES)).collect();
    match images.iter().position(|p| stem_is(p, COVER_NAMES)) {
        Some(index) => Some(images.swap_remove(index)),
        None => images.into_iter().next(),
    }
}

/// O banner de uma pasta: só a imagem chamada banner ou hero.
pub fn best_banner_in(dir: &Path) -> Option<PathBuf> {
    images_in(dir).into_iter().find(|p| stem_is(p, BANNER_NAMES))
}

/// Capas de `<biblioteca>\capas`, pela chave do nome. Só lê essa pasta.
pub fn imported_covers(library: &Path) -> HashMap<String, String> {
    let mut covers = HashMap::new();
    let Ok(entries) = std::fs::read_dir(library.join(COVERS_DIR)) else { return covers };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() {
            continue;
        }
        let path = entry.path();
        let (name, image) = if kind.is_dir() {
            (entry.file_name().to_string_lossy().into_owned(), best_cover_in(&path))
        } else if is_cover_image(&path) {
            (path.file_stem().unwrap_or_default().to_string_lossy().into_owned(), Some(path.clone()))
        } else {
            continue;
        };
        let key = cover_key(&name);
        if let (false, Some(image)) = (key.is_empty(), image) {
            covers.insert(key, image.to_string_lossy().into_owned());
        }
    }
    covers
}

/// Banners de `<biblioteca>\capas\<jogo>`, pela chave do nome da pasta.
pub fn imported_banners(library: &Path) -> HashMap<String, String> {
    let mut banners = HashMap::new();
    let Ok(entries) = std::fs::read_dir(library.join(COVERS_DIR)) else { return banners };
    for entry in entries.flatten() {
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_symlink() || !kind.is_dir() {
            continue;
        }
        let key = cover_key(&entry.file_name().to_string_lossy());
        if let (false, Some(image)) = (key.is_empty(), best_banner_in(&entry.path())) {
            banners.insert(key, image.to_string_lossy().into_owned());
        }
    }
    banners
}

/// Capa local do jogo: a importada por nome ou a baixada do SteamGridDB.
pub fn local_cover(game_id: &str, title: &str, covers: &HashMap<String, String>) -> Option<String> {
    covers.get(&cover_key(title)).cloned().or_else(|| cached(game_id))
}

/// Banner local do jogo: o importado por nome ou o baixado do SteamGridDB.
pub fn local_hero(game_id: &str, title: &str, banners: &HashMap<String, String>) -> Option<String> {
    banners.get(&cover_key(title)).cloned().or_else(|| cached_hero(game_id))
}

/// Capas e banners locais de uma vez, para montar a visão de vários jogos.
pub struct LocalArt {
    covers: HashMap<String, String>,
    banners: HashMap<String, String>,
}

impl LocalArt {
    pub fn load(library: &Path) -> Self {
        LocalArt { covers: imported_covers(library), banners: imported_banners(library) }
    }
    pub fn cover(&self, game_id: &str, title: &str) -> Option<String> {
        local_cover(game_id, title, &self.covers)
    }
    pub fn hero(&self, game_id: &str, title: &str) -> Option<String> {
        local_hero(game_id, title, &self.banners)
    }
    /// Uma capa escolhida ou importada pelo usuário vale mais do que a quadrada baixada.
    fn square_allowed(&self, title: &str, chosen: bool) -> bool {
        !chosen && !self.covers.contains_key(&cover_key(title))
    }
    /// O jogo como as telas o veem, com todas as imagens.
    pub fn view(&self, store: &Store, game: &Game) -> GameView {
        // Escolhido em "Procurar imagens": vale mais do que as importadas.
        if let Some(key) = store.sgdb_id(&game.id).map(|id| chosen_key(&game.id, id)) {
            let cover = cached(&key).or_else(|| self.cover(&game.id, &game.title));
            let hero = cached_hero(&key).or_else(|| self.hero(&game.id, &game.title));
            let mut view = store.view(game, cover, hero);
            if !store.has_chosen_art(&game.id) {
                view.square = cached_file(&key, SQUARE_SUFFIX);
            }
            return view;
        }
        let mut view = store.view(game, self.cover(&game.id, &game.title), self.hero(&game.id, &game.title));
        if self.square_allowed(&game.title, store.has_chosen_art(&game.id)) {
            view.square = cached_file(&game.id, SQUARE_SUFFIX);
        }
        view
    }
}

/// Imagens de um jogo escolhido à mão no SteamGridDB ficam em arquivos próprios, então a tela não
/// mostra a imagem anterior guardada na memória.
fn chosen_key(game_id: &str, sgdb: u64) -> String {
    format!("{game_id}#{sgdb}")
}

const KEY_REFUSED: &str = "O SteamGridDB recusou a chave. Confira em Configurações.";

fn get_json(url: &str, key: &str) -> Result<serde_json::Value, String> {
    let response = ureq::get(url)
        .set("Authorization", &format!("Bearer {key}"))
        .timeout(std::time::Duration::from_secs(20))
        .call();
    match response {
        Ok(response) => response.into_json().map_err(|e| e.to_string()),
        // O jogo não está no SteamGridDB: não é uma falha.
        Err(ureq::Error::Status(404, _)) => Ok(serde_json::Value::Null),
        Err(ureq::Error::Status(401 | 403, _)) => Err(KEY_REFUSED.into()),
        Err(e) => Err(e.to_string()),
    }
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Found {
    pub id: u64,
    pub name: String,
    pub year: Option<i64>,
}

fn parse_search(doc: &serde_json::Value) -> Vec<Found> {
    let Some(list) = doc["data"].as_array() else { return vec![] };
    list.iter()
        .filter_map(|g| {
            Some(Found {
                id: g["id"].as_u64()?,
                name: g["name"].as_str()?.to_string(),
                year: g["release_date"].as_i64().map(|secs| 1970 + secs.div_euclid(31_556_952)),
            })
        })
        .collect()
}

/// Jogos do SteamGridDB com este nome.
pub fn search(term: &str, key: &str) -> Result<Vec<Found>, String> {
    Ok(parse_search(&get_json(&format!("{API}/search/autocomplete/{}", percent_encode(term)), key)?))
}

/// O jogo certo entre os resultados: um nome igual ou parecido, senão o primeiro da busca pelo título.
/// A pasta do jogo (`hint`) só vale com nome igual ou parecido, porque pode ser qualquer coisa.
fn resolve(title: &str, hint: Option<&str>, search: &mut dyn FnMut(&str) -> Result<Vec<Found>, String>) -> Result<Option<u64>, String> {
    let mut similar = None;
    let mut first = None;
    for (base, from_hint) in [(Some(title), false), (hint, true)] {
        let Some(base) = base else { continue };
        for term in titles::search_terms(base) {
            let results = search(&term)?;
            match titles::best(&term, &results, |f| f.name.as_str()) {
                Some((titles::Match::Exact, found)) => return Ok(Some(found.id)),
                Some((_, found)) if similar.is_none() => similar = Some(found.id),
                _ => {}
            }
            if !from_hint && first.is_none() {
                first = results.first().map(|f| f.id);
            }
        }
    }
    Ok(similar.or(first))
}

fn first_grid_url(doc: &serde_json::Value) -> Option<String> {
    doc["data"].as_array()?.first()?["url"].as_str().map(String::from)
}

fn percent_encode(text: &str) -> String {
    text.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' => (b as char).to_string(),
            _ => format!("%{b:02X}"),
        })
        .collect()
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum ArtKind {
    Cover,
    Square,
    Hero,
}

impl ArtKind {
    /// Caminho da API. Capas pedem o formato vertical; banners vêm em qualquer tamanho.
    fn path(self, platform: &str, id: &str) -> String {
        match self {
            ArtKind::Cover => format!("{API}/grids/{platform}/{id}?dimensions=600x900,660x930"),
            ArtKind::Square => format!("{API}/grids/{platform}/{id}?dimensions=512x512,1024x1024"),
            ArtKind::Hero => format!("{API}/heroes/{platform}/{id}"),
        }
    }
    fn file_suffix(self) -> &'static str {
        match self {
            ArtKind::Cover => "",
            ArtKind::Square => SQUARE_SUFFIX,
            ArtKind::Hero => HERO_SUFFIX,
        }
    }
}

fn download(url: &str, game_id: &str, kind: ArtKind) -> Result<(), String> {
    if !url.starts_with("https://") {
        return Err("URL de imagem insegura".into());
    }
    let lower = url.to_lowercase();
    let ext = if lower.ends_with(".png") { "png" } else if lower.ends_with(".webp") { "webp" } else { "jpg" };
    let response = ureq::get(url).timeout(std::time::Duration::from_secs(60)).call().map_err(|e| e.to_string())?;
    let mut bytes = vec![];
    std::io::Read::read_to_end(&mut std::io::Read::take(response.into_reader(), MAX_IMAGE_BYTES), &mut bytes).map_err(|e| e.to_string())?;
    std::fs::create_dir_all(art_dir()).map_err(|e| e.to_string())?;
    std::fs::write(art_dir().join(format!("{}{}.{ext}", file_stem(game_id), kind.file_suffix())), bytes).map_err(|e| e.to_string())
}

#[derive(Serialize, Clone)]
struct ArtProgress {
    done: usize,
    total: usize,
    found: usize,
    error: Option<String>,
    finished: bool,
}

/// Um jogo com imagens faltando.
struct Missing {
    title: String,
    game_id: String,
    /// Nome da pasta do jogo, para quando o título não achar nada.
    hint: Option<String>,
    /// Jogo do SteamGridDB escolhido à mão.
    chosen: Option<u64>,
    /// Chave dos arquivos no cache.
    file_key: String,
    kinds: Vec<ArtKind>,
}

fn list_missing(state: &AppState) -> Vec<Missing> {
    let store = state.store.lock().unwrap();
    let local = LocalArt::load(Path::new(&store.library_dir()));
    let games = state.games.lock().unwrap();
    games
        .iter()
        .filter_map(|g| {
            let chosen = store.sgdb_id(&g.id);
            let file_key = chosen.map_or_else(|| g.id.clone(), |id| chosen_key(&g.id, id));
            let mut kinds = vec![ArtKind::Cover, ArtKind::Square, ArtKind::Hero];
            if chosen.is_some() {
                kinds.retain(|k| cached_file(&file_key, k.file_suffix()).is_none());
            } else {
                let view = local.view(&store, g);
                kinds.retain(|k| match k {
                    ArtKind::Cover => view.art.is_none(),
                    ArtKind::Square => view.square.is_none() && local.square_allowed(&g.title, store.has_chosen_art(&g.id)),
                    ArtKind::Hero => view.hero.is_none(),
                });
            }
            let hint = match &g.launch {
                Launch::Exec { path, .. } if g.source == "manual" => titles::folder_title(path),
                _ => None,
            };
            (!kinds.is_empty()).then(|| Missing { title: g.title.clone(), game_id: g.id.clone(), hint, chosen, file_key, kinds })
        })
        .collect()
}

/// Baixa o que falta de um jogo e devolve quantas imagens achou.
fn fetch_game(game: &Missing, key: &str) -> Result<usize, String> {
    let mut found = 0;
    let mut resolved: Option<Option<u64>> = game.chosen.map(Some);
    for &kind in &game.kinds {
        let mut url = None;
        if let (None, Some(appid)) = (game.chosen, game.game_id.strip_prefix("steam:")) {
            url = first_grid_url(&get_json(&kind.path("steam", appid), key)?);
        }
        if url.is_none() {
            let id = match resolved {
                Some(id) => id,
                None => *resolved.insert(resolve(&game.title, game.hint.as_deref(), &mut |term| search(term, key))?),
            };
            if let Some(id) = id {
                url = first_grid_url(&get_json(&kind.path("game", &id.to_string()), key)?);
            }
        }
        if let Some(url) = url {
            download(&url, &game.file_key, kind)?;
            found += 1;
        }
    }
    Ok(found)
}

/// Uma busca de cada vez: a segunda espera e só baixa o que ainda faltar.
static FETCHING: Mutex<()> = Mutex::new(());
/// O que a busca automática já tentou desde que o Sofa abriu, para não repetir o que não existe.
static TRIED: Mutex<Option<HashSet<String>>> = Mutex::new(None);

/// Devolve `false` quando vale tentar de novo mais tarde, como sem internet.
fn fetch(app: &AppHandle, state: &AppState, automatic: bool) -> bool {
    let _running = FETCHING.lock().unwrap_or_else(|e| e.into_inner());
    let report = |progress: ArtProgress| {
        let _ = app.emit("art-progress", progress);
    };
    let Some(key) = crate::credentials::load() else {
        if !automatic {
            report(ArtProgress { done: 0, total: 0, found: 0, error: Some("Nenhuma chave configurada.".into()), finished: true });
        }
        return true;
    };
    let mark = |g: &Missing| format!("{}|{}|{:?}", g.file_key, g.title, g.kinds);
    let mut missing = list_missing(state);
    if automatic {
        let tried = TRIED.lock().unwrap();
        missing.retain(|g| !tried.as_ref().is_some_and(|t| t.contains(&mark(g))));
        if missing.is_empty() {
            return true;
        }
    }
    let total = missing.iter().map(|g| g.kinds.len()).sum();
    let (mut done, mut found, mut error) = (0, 0, None);
    for game in &missing {
        match fetch_game(game, &key) {
            Ok(count) => {
                found += count;
                TRIED.lock().unwrap().get_or_insert_with(HashSet::new).insert(mark(game));
            }
            Err(e) => error = Some(e),
        }
        // Mesmo com um erro no meio, alguma imagem pode ter chegado.
        let _ = app.emit("library-changed", ());
        done += game.kinds.len();
        report(ArtProgress { done, total, found, error: error.clone(), finished: false });
        if error.as_deref() == Some(KEY_REFUSED) {
            break;
        }
    }
    let ok = error.is_none() || error.as_deref() == Some(KEY_REFUSED);
    report(ArtProgress { done, total, found, error, finished: true });
    ok
}

/// Pedido nas Configurações: tenta tudo o que falta e mostra o andamento.
pub fn fetch_missing(app: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || fetch(&app, &state, false));
}

/// Chamado sempre que a biblioteca muda: busca só o que é novo, sem incomodar.
pub fn fetch_new(app: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || fetch(&app, &state, true));
}

/// Ao abrir o Sofa. Com o Windows recém-ligado, a internet pode demorar alguns minutos.
pub fn fetch_at_start(app: AppHandle, state: Arc<AppState>) {
    std::thread::spawn(move || {
        for _ in 0..5 {
            if fetch(&app, &state, true) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_secs(60));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_library(tag: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("sofa-capas-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join(COVERS_DIR)).unwrap();
        dir
    }

    fn write(path: PathBuf) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, b"x").unwrap();
    }

    #[test]
    fn chave_ignora_o_que_nao_cabe_em_nome_de_arquivo() {
        assert_eq!(cover_key("Batman™: Arkham Origins"), cover_key("Batman Arkham Origins"));
        assert_eq!(cover_key("LEGO® Batman™: The Videogame"), cover_key("lego batman the videogame"));
        assert_eq!(cover_key("Pokémon"), cover_key("POKEMON"));
        assert_eq!(cover_key("Zelda (USA) [v1]"), cover_key("zelda"));
        assert_ne!(cover_key("Half-Life"), cover_key("Half-Life 2"));
    }

    #[test]
    fn encontra_capas_soltas_e_em_pastas() {
        let library = temp_library("achar");
        let dir = library.join(COVERS_DIR);
        write(dir.join("Dusklight.png"));
        write(dir.join("Batman Arkham Origins").join("arte").join("a.jpg"));
        write(dir.join("Com Capa").join("a.jpg"));
        write(dir.join("Com Capa").join("capa.webp"));
        write(dir.join("Sem Imagem").join("leia.txt"));
        write(dir.join("solto.txt"));
        let covers = imported_covers(&library);
        assert!(covers[&cover_key("DUSKLIGHT")].ends_with("Dusklight.png"));
        assert!(covers[&cover_key("Batman™: Arkham Origins")].ends_with("a.jpg"));
        assert!(covers[&cover_key("Com Capa")].ends_with("capa.webp"));
        assert_eq!(covers.len(), 3);
        std::fs::remove_dir_all(library).unwrap();
    }

    #[test]
    fn capa_e_banner_ficam_cada_um_no_seu_papel() {
        let library = temp_library("papeis");
        let dir = library.join(COVERS_DIR);
        write(dir.join("Dusklight").join("capa.png"));
        write(dir.join("Dusklight").join("banner.png"));
        write(dir.join("So Banner").join("banner.jpg"));
        write(dir.join("Com Hero").join("hero.webp"));
        write(dir.join("Com Hero").join("a.jpg"));
        write(dir.join("Sem Nome").join("foto.jpg"));
        write(dir.join("Solto.png"));

        let covers = imported_covers(&library);
        let banners = imported_banners(&library);
        assert!(covers[&cover_key("Dusklight")].ends_with("capa.png"));
        assert!(banners[&cover_key("Dusklight")].ends_with("banner.png"));
        assert!(!covers.contains_key(&cover_key("So Banner")), "banner sozinho não vira capa");
        assert!(banners[&cover_key("So Banner")].ends_with("banner.jpg"));
        assert!(covers[&cover_key("Com Hero")].ends_with("a.jpg"));
        assert!(banners[&cover_key("Com Hero")].ends_with("hero.webp"));
        assert!(covers.contains_key(&cover_key("Sem Nome")));
        assert!(!banners.contains_key(&cover_key("Sem Nome")), "imagem qualquer não vira banner");
        assert!(!banners.contains_key(&cover_key("Solto")));
        std::fs::remove_dir_all(library).unwrap();
    }

    #[test]
    fn caminhos_e_nomes_de_capa_e_banner_sao_diferentes() {
        assert!(ArtKind::Cover.path("steam", "70").contains("/grids/steam/70?dimensions="));
        assert!(ArtKind::Hero.path("steam", "70").ends_with("/heroes/steam/70"));
        assert!(ArtKind::Hero.path("game", "9").ends_with("/heroes/game/9"));
        assert!(ArtKind::Square.path("steam", "70").ends_with("/grids/steam/70?dimensions=512x512,1024x1024"));
        assert_eq!(ArtKind::Square.file_suffix(), SQUARE_SUFFIX);
        assert_eq!(ArtKind::Cover.file_suffix(), "");
        assert_eq!(ArtKind::Hero.file_suffix(), HERO_SUFFIX);
    }

    #[test]
    fn capa_do_usuario_vale_mais_que_a_quadrada() {
        let mut covers = HashMap::new();
        covers.insert(cover_key("Dusklight"), "Dusklight.png".to_string());
        let local = LocalArt { covers, banners: HashMap::new() };
        assert!(local.square_allowed("Half-Life", false));
        assert!(!local.square_allowed("Half-Life", true), "capa escolhida nos detalhes");
        assert!(!local.square_allowed("DUSKLIGHT", false), "capa importada");
    }

    #[test]
    fn sem_pasta_de_capas_nao_ha_capas() {
        let dir = std::env::temp_dir().join(format!("sofa-sem-capas-{}", std::process::id()));
        assert!(imported_covers(&dir).is_empty());
    }

    #[test]
    fn nome_de_arquivo_e_estavel_e_seguro() {
        let a = file_stem(r"emu:cemu:d:\jogos\mario kart.wua");
        assert_eq!(a, file_stem(r"emu:cemu:d:\jogos\mario kart.wua"));
        assert_ne!(a, file_stem("steam:70"));
        assert!(a.chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn codifica_titulo_para_url() {
        assert_eq!(percent_encode("Demon's Souls/é"), "Demon%27s%20Souls%2F%C3%A9");
    }

    fn found(id: u64, name: &str) -> Found {
        Found { id, name: name.into(), year: None }
    }

    #[test]
    fn le_resultados_da_busca() {
        let doc = serde_json::json!({"data":[{"id":7,"name":"Portal","release_date":1191974400},{"id":8,"name":"Sem data"},{"name":"sem id"}]});
        assert_eq!(parse_search(&doc), vec![Found { id: 7, name: "Portal".into(), year: Some(2007) }, found(8, "Sem data")]);
        assert!(parse_search(&serde_json::Value::Null).is_empty());
    }

    #[test]
    fn acha_o_jogo_pelo_nome_pela_pasta_ou_pelo_primeiro_resultado() {
        let mut asked = vec![];
        let mut fake = |term: &str| {
            asked.push(term.to_string());
            Ok(match term {
                "Portal" => vec![found(2, "Portal 2"), found(1, "Portal")],
                "Elden Ring" => vec![found(3, "ELDEN RING")],
                "GTA V" => vec![found(4, "Grand Theft Auto V")],
                "sekiro" => vec![],
                "Sekiro Shadows Die Twice" => vec![found(5, "Sekiro: Shadows Die Twice")],
                _ => vec![],
            })
        };
        assert_eq!(resolve("Portal", None, &mut fake), Ok(Some(1)), "o igual vence o primeiro");
        assert_eq!(resolve("EldenRing", None, &mut fake), Ok(Some(3)), "palavras separadas");
        assert_eq!(resolve("GTA V", Some("Coisas"), &mut fake), Ok(Some(4)), "sigla: vale o primeiro");
        assert_eq!(resolve("sekiro", Some("Sekiro Shadows Die Twice"), &mut fake), Ok(Some(5)), "nome da pasta");
        assert_eq!(resolve("nada", None, &mut fake), Ok(None));
        assert!(asked.contains(&"EldenRing".to_string()));
    }

    #[test]
    fn imagem_escolhida_usa_outro_arquivo() {
        assert_ne!(file_stem(&chosen_key("manual:1", 5)), file_stem("manual:1"));
        assert_ne!(chosen_key("manual:1", 5), chosen_key("manual:1", 6));
    }

    /// Consulta de verdade, com a chave guardada: `cargo test busca_real -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn busca_real() {
        let key = crate::credentials::load().expect("sem chave");
        for title in ["DARKSOULSIII", "EldenRing", "Hollow.Knight.v1.5", "The Legend of Zelda The Wind Waker HD", "GTA V", "Dusklight"] {
            let id = resolve(title, None, &mut |t| search(t, &key)).unwrap();
            let images = id.map(|id| {
                [ArtKind::Cover, ArtKind::Square, ArtKind::Hero]
                    .map(|k| first_grid_url(&get_json(&k.path("game", &id.to_string()), &key).unwrap()).is_some())
            });
            println!("{title}: {id:?} capa/quadrada/banner {images:?}");
        }
    }

    #[test]
    fn extrai_primeira_capa() {
        let doc = serde_json::json!({"data":[{"url":"https://x/a.png"},{"url":"https://x/b.png"}]});
        assert_eq!(first_grid_url(&doc).as_deref(), Some("https://x/a.png"));
        assert_eq!(first_grid_url(&serde_json::json!({"data":[]})), None);
    }
}
