//! Nomes de jogos: limpa nomes de arquivo e de pasta e escolhe o resultado certo de uma busca.

use crate::providers::emulator::clean_title;
use std::path::Path;

/// Palavras de distribuição, que não fazem parte do nome do jogo.
const NOISE: &[&str] = &[
    "repack", "fitgirl", "dodi", "gog", "portable", "portatil", "windows", "win", "win32", "win64", "x64", "x86", "64bit", "32bit",
    "shipping", "launcher", "setup", "installer",
];
/// Pastas e executáveis com nomes genéricos: o nome do jogo está mais acima.
const GENERIC: &[&str] = &[
    "bin", "bin32", "bin64", "binaries", "win32", "win64", "x64", "x86", "windows", "release", "build", "dist", "game", "gamefiles",
    "system", "retail", "app", "launcher", "start", "play", "main", "client", "wingdk",
];
/// Pastas onde se guardam vários jogos: daqui para cima não há nome de jogo.
const CONTAINERS: &[&str] = &[
    "games", "jogos", "roms", "downloads", "desktop", "documents", "documentos", "users", "program files", "program files (x86)", "pc",
    "common", "steamapps", "dump", "sofa",
];

fn is_version(token: &str) -> bool {
    let lower = token.to_lowercase();
    let digits = lower.strip_prefix('v').unwrap_or(&lower);
    let numeric = !digits.is_empty() && digits.starts_with(|c: char| c.is_ascii_digit()) && digits.chars().all(|c| c.is_ascii_digit() || c == '.');
    numeric && (lower.starts_with('v') || digits.contains('.'))
}

/// "Dusklight-v1.2-win64" → "Dusklight"; "Hollow.Knight" → "Hollow Knight". Um nome já limpo não muda.
pub fn tidy_title(name: &str) -> String {
    let base = clean_title(name);
    let mut words: Vec<String> = vec![];
    for chunk in base.split_whitespace() {
        // Só separa por ponto quando não é versão nem abreviação, como "S.T.A.L.K.E.R." ou "Dr.".
        let parts: Vec<&str> = if is_version(chunk) { vec![chunk] } else { chunk.split('-').filter(|p| !p.is_empty()).collect() };
        let has_noise = parts.len() > 1 && parts.iter().any(|p| is_version(p) || NOISE.contains(&p.to_lowercase().as_str()));
        if has_noise || !base.contains(' ') && parts.len() > 1 && chunk.len() > 12 {
            words.extend(parts.iter().map(|p| p.to_string()));
        } else {
            words.push(chunk.to_string());
        }
    }
    if words.len() == 1 && !is_version(&words[0]) {
        let pieces: Vec<String> = words[0].split('.').filter(|p| !p.is_empty()).map(String::from).collect();
        if pieces.len() > 1 && pieces.iter().filter(|p| p.len() > 1).count() > 1 {
            words = pieces;
        }
    }
    let kept: Vec<String> = words
        .iter()
        .enumerate()
        .filter(|(i, w)| *i == 0 || *w != "-" && !is_version(w) && !NOISE.contains(&w.to_lowercase().as_str()))
        .map(|(_, w)| w.clone())
        .collect();
    if kept.is_empty() { base } else { kept.join(" ") }
}

/// "EldenRing" → "Elden Ring", "DARKSOULS3" → "DARKSOULS 3". Só para a busca: estragaria nomes como "NieR".
fn split_words(title: &str) -> String {
    let chars: Vec<char> = title.chars().collect();
    let mut out = String::new();
    for (i, &c) in chars.iter().enumerate() {
        if i > 0 {
            let before = chars[i - 1];
            let next_lower = chars.get(i + 1).is_some_and(|n| n.is_lowercase());
            let word_starts = c.is_uppercase() && (before.is_lowercase() || before.is_uppercase() && next_lower);
            let number_edge = c.is_ascii_digit() && before.is_alphabetic() || c.is_uppercase() && before.is_ascii_digit();
            if word_starts || number_edge {
                out.push(' ');
            }
        }
        out.push(c);
    }
    out
}

/// O nome da pasta do jogo a partir do `.exe`, pulando pastas como `bin\win64`.
pub fn folder_title(exe: &str) -> Option<String> {
    for dir in Path::new(exe).ancestors().skip(1) {
        let name = dir.file_name()?.to_string_lossy().into_owned();
        let lower = name.to_lowercase();
        if CONTAINERS.contains(&lower.as_str()) {
            return None;
        }
        if !GENERIC.contains(&lower.as_str()) {
            return Some(tidy_title(&name));
        }
    }
    None
}

pub fn is_generic(name: &str) -> bool {
    GENERIC.contains(&name.to_lowercase().as_str())
}

/// Sugestão de nome ao adicionar um `.exe`: a pasta costuma trazer o nome completo.
pub fn suggest(exe: &str) -> String {
    let stem = Path::new(exe).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    folder_title(exe).unwrap_or_else(|| tidy_title(&stem))
}

/// O que buscar, em ordem: o nome como está, limpo e com as palavras separadas.
pub fn search_terms(title: &str) -> Vec<String> {
    let tidy = tidy_title(title);
    let mut terms: Vec<String> = vec![];
    for term in [clean_title(title), tidy.clone(), split_words(&tidy)] {
        if !term.is_empty() && !terms.iter().any(|t| t.eq_ignore_ascii_case(&term)) {
            terms.push(term);
        }
    }
    terms
}

fn roman(word: &str) -> Option<&'static str> {
    Some(match word {
        "ii" => "2", "iii" => "3", "iv" => "4", "v" => "5", "vi" => "6", "vii" => "7", "viii" => "8", "ix" => "9", "x" => "10",
        _ => return None,
    })
}

/// Palavras comparáveis: sem acentos nem símbolos, e com "III" igual a "3".
fn words(title: &str) -> Vec<String> {
    split_words(&clean_title(title).replace(['\'', '’', '™', '®', '©'], ""))
        .split(|c: char| !c.is_alphanumeric())
        .map(crate::art::cover_key)
        .filter(|w| !w.is_empty())
        .map(|w| roman(&w).map(String::from).unwrap_or(w))
        .collect()
}

#[derive(Clone, Copy, PartialEq, PartialOrd, Debug)]
pub enum Match {
    None,
    Similar,
    Exact,
}

/// Compara dois nomes. Números diferentes nunca combinam: "Portal" não é "Portal 2".
pub fn compare(a: &str, b: &str) -> Match {
    let (wa, wb) = (words(a), words(b));
    let (ka, kb) = (wa.concat(), wb.concat());
    if ka.is_empty() || kb.is_empty() {
        return Match::None;
    }
    if ka == kb {
        return Match::Exact;
    }
    let numbers = |list: &[String]| list.iter().filter(|w| w.chars().all(|c| c.is_ascii_digit())).cloned().collect::<Vec<_>>();
    if numbers(&wa) != numbers(&wb) {
        return Match::None;
    }
    let (short, long) = if wa.len() <= wb.len() { (&wa, &wb) } else { (&wb, &wa) };
    let shared = short.iter().filter(|w| long.contains(w)).count();
    let all_words = shared == short.len() && shared * 2 >= long.len();
    if all_words || shared * 10 >= long.len() * 7 { Match::Similar } else { Match::None }
}

/// O melhor resultado para um nome, preferindo o igual ao parecido.
pub fn best<'a, T>(title: &str, results: &'a [T], name: impl Fn(&T) -> &str) -> Option<(Match, &'a T)> {
    let mut found: Option<(Match, &T)> = None;
    for result in results {
        let score = compare(title, name(result));
        if score > found.as_ref().map_or(Match::None, |(s, _)| *s) {
            found = Some((score, result));
        }
    }
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn limpa_nomes_de_arquivo() {
        assert_eq!(tidy_title("Dusklight-v1.2-win64"), "Dusklight");
        assert_eq!(tidy_title("Hollow.Knight"), "Hollow Knight");
        assert_eq!(tidy_title("Hollow Knight v1.5.78 [FitGirl Repack]"), "Hollow Knight");
        assert_eq!(tidy_title("The_Witcher_3"), "The Witcher 3");
        assert_eq!(tidy_title("Stardew Valley - GOG"), "Stardew Valley");
    }

    #[test]
    fn nome_limpo_nao_muda() {
        for name in ["Half-Life 2", "Spider-Man", "NieR Automata", "FIFA 23", "S.T.A.L.K.E.R.", "Dr. Mario", "Portal", "2048"] {
            assert_eq!(tidy_title(name), name);
        }
    }

    #[test]
    fn nome_vem_da_pasta_do_jogo() {
        assert_eq!(suggest(r"D:\Jogos\DARK SOULS III\Game\DarkSoulsIII.exe"), "DARK SOULS III");
        assert_eq!(suggest(r"C:\Hades\x64\Hades.exe"), "Hades");
        // Solto numa pasta de vários jogos: vale o nome do arquivo.
        assert_eq!(suggest(r"D:\Jogos\Celeste.exe"), "Celeste");
        assert_eq!(suggest(r"D:\Celeste.exe"), "Celeste");
    }

    #[test]
    fn busca_tambem_com_palavras_separadas() {
        assert_eq!(search_terms("EldenRing"), vec!["EldenRing", "Elden Ring"]);
        assert_eq!(search_terms("DARKSOULS3"), vec!["DARKSOULS3", "DARKSOULS 3"]);
        assert_eq!(search_terms("Portal 2"), vec!["Portal 2"]);
    }

    #[test]
    fn compara_nomes() {
        assert_eq!(compare("DARKSOULSIII", "DARK SOULS 3"), Match::None);
        assert_eq!(compare("Dark Souls 3", "DARK SOULS™ III"), Match::Exact);
        assert_eq!(compare("Pokemon Sword", "Pokémon Sword"), Match::Exact);
        assert_eq!(compare("Portal", "Portal 2"), Match::None);
        assert_eq!(compare("The Witcher 3", "The Witcher 3: Wild Hunt"), Match::Similar);
        assert_eq!(compare("Hades", "Stardew Valley"), Match::None);
    }

    #[test]
    fn prefere_o_igual_ao_parecido() {
        let results = ["The Witcher 3: Wild Hunt", "The Witcher 3"];
        assert_eq!(best("The Witcher 3", &results, |r| r).unwrap().1, &"The Witcher 3");
        assert!(best("Portal", &["Portal 2", "Portal Knights 5"], |r| r).is_none());
    }
}
