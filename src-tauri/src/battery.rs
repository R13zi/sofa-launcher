//! Bateria do controle: estado mostrado nos menus e aviso de bateria baixa.

use serde::Serialize;
use std::sync::{Mutex, OnceLock};
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum PowerState {
    Battery,
    Charging,
    Full,
    Wired,
    /// Controle conectado, mas sem leitura de bateria.
    Unknown,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Battery {
    pub state: PowerState,
    /// De 0 a 100; ausente quando o controle não informa.
    pub percent: Option<u8>,
}

/// Último valor lido, para os menus mostrarem ao abrir.
pub static CURRENT: Mutex<Option<Battery>> = Mutex::new(None);

/// Limiares do aviso, do mais grave para o menos.
const THRESHOLDS: [u8; 2] = [10, 20];
/// Acima disto o aviso é rearmado.
const REARM_ABOVE: u8 = 25;
/// Sem aviso dado.
pub const NOT_WARNED: u8 = 100;

/// Traduz o estado do SDL: 1 = na bateria, 2 = sem bateria (cabo), 3 = carregando, 4 = carregado.
pub fn from_sdl(state: i32, percent: i32) -> Option<Battery> {
    let state = match state {
        1 => PowerState::Battery,
        2 => PowerState::Wired,
        3 => PowerState::Charging,
        4 => PowerState::Full,
        _ => return None,
    };
    let percent = (0..=100).contains(&percent).then_some(percent as u8);
    Some(Battery { state, percent })
}

/// Nomes de controles, para separar dos fones e teclados Bluetooth.
pub fn looks_like_gamepad(name: &str) -> bool {
    let name = name.to_lowercase();
    ["controller", "gamepad", "dualsense", "dualshock", "joy-con", "xbox"].iter().any(|k| name.contains(k))
}

/// Fabricante, produto e versão do firmware: distinguem dois controles pareados no mesmo PC.
pub type Model = (u16, u16, u16);

/// Um controle pareado por Bluetooth, ligado ou não.
#[derive(Clone, Copy, Debug)]
pub struct Paired {
    pub connected: bool,
    pub percent: Option<u8>,
    pub model: Option<Model>,
}

/// Os 12 dígitos do endereço Bluetooth que seguem `marker` no identificador do dispositivo.
fn address_after<'a>(id: &'a str, marker: &str) -> Option<&'a str> {
    let rest = &id[id.find(marker)? + marker.len()..];
    rest.get(..12).filter(|a| a.bytes().all(|b| b.is_ascii_hexdigit()))
}

/// Endereço e modelo num serviço do controle: `BTHLEDEVICE\{…}_DEV_VID&02045E_PID&0B13_REV&0509_<endereço>\…`.
pub fn service_model(id: &str) -> Option<(&str, Model)> {
    let field = |marker: &str, skip: usize| {
        let start = id.find(marker)? + marker.len() + skip;
        u16::from_str_radix(id.get(start..start + 4)?, 16).ok()
    };
    // O VID traz antes dois dígitos que dizem quem o registrou.
    let model = (field("VID&", 2)?, field("PID&", 0)?, field("REV&", 0)?);
    let revision = id.find("REV&")?;
    Some((address_after(&id[revision + 8..], "_")?, model))
}

/// Bateria do controle em uso, entre os pareados. O Windows guarda a última leitura também dos
/// desligados, então só valem os ligados: de preferência o do mesmo modelo e firmware. Entre dois
/// iguais não há como saber qual é, e vale a menor, para o aviso não chegar tarde.
pub fn percent_in_use(pads: &[Paired], in_use: Model) -> Option<u8> {
    let affinity = |pad: &Paired| match pad.model {
        Some(model) if model == in_use => 2,
        Some((vendor, product, _)) if (vendor, product) == (in_use.0, in_use.1) => 1,
        _ => 0,
    };
    let connected = || pads.iter().filter(|p| p.connected);
    let best = connected().map(affinity).max()?;
    connected().filter(|p| affinity(p) == best).filter_map(|p| p.percent).min()
}

/// Controles pareados por Bluetooth, com a mesma porcentagem que o Windows mostra em
/// Configurações → Bluetooth. Serve para controles, como os do Xbox, em que o SDL não informa a bateria.
pub fn paired_gamepads() -> Vec<Paired> {
    use windows::core::GUID;
    use windows::Win32::Devices::DeviceAndDriverInstallation::*;
    use windows::Win32::Devices::Properties::{DEVPKEY_Device_FriendlyName, DEVPROPTYPE};
    use windows::Win32::Foundation::DEVPROPKEY;

    const BATTERY: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x104ea319_6ee2_4701_bd47_8ddbf425bbe5), pid: 2 };
    const CONNECTED: DEVPROPKEY = DEVPROPKEY { fmtid: GUID::from_u128(0x83da6326_97a6_4088_9453_a1923f573b29), pid: 15 };

    let mut pads: Vec<(String, Paired)> = vec![];
    let mut models: Vec<(String, Model)> = vec![];
    unsafe {
        let Ok(set) = SetupDiGetClassDevsW(Some(&GUID_DEVCLASS_BLUETOOTH), None, None, DIGCF_PRESENT) else { return vec![] };
        for index in 0.. {
            let mut data = SP_DEVINFO_DATA { cbSize: std::mem::size_of::<SP_DEVINFO_DATA>() as u32, ..Default::default() };
            if SetupDiEnumDeviceInfo(set, index, &mut data).is_err() {
                break;
            }
            let mut id_buf = [0u16; 512];
            if SetupDiGetDeviceInstanceIdW(set, &data, Some(&mut id_buf), None).is_err() {
                continue;
            }
            let length = id_buf.iter().position(|&c| c == 0).unwrap_or(id_buf.len());
            let id = String::from_utf16_lossy(&id_buf[..length]).to_uppercase();
            if let Some((address, model)) = service_model(&id) {
                models.push((address.to_string(), model));
                continue;
            }
            let mut kind = DEVPROPTYPE::default();
            let mut name_buf = [0u8; 512];
            let mut size = 0u32;
            if SetupDiGetDevicePropertyW(set, &data, &DEVPKEY_Device_FriendlyName, &mut kind, Some(&mut name_buf), Some(&mut size), 0).is_err() {
                continue;
            }
            let units: Vec<u16> = name_buf[..size as usize].chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
            if !looks_like_gamepad(String::from_utf16_lossy(&units).trim_end_matches('\0')) {
                continue;
            }
            let mut byte = |key: &DEVPROPKEY| {
                let mut value = [0u8; 1];
                SetupDiGetDevicePropertyW(set, &data, key, &mut kind, Some(&mut value), None, 0).is_ok().then_some(value[0])
            };
            let pad = Paired {
                // Sem a informação, conta como ligado.
                connected: byte(&CONNECTED) != Some(0),
                percent: byte(&BATTERY).filter(|p| *p <= 100),
                model: None,
            };
            pads.push((address_after(&id, "\\DEV_").unwrap_or_default().to_string(), pad));
        }
        let _ = SetupDiDestroyDeviceInfoList(set);
    }
    pads.into_iter()
        .map(|(address, pad)| Paired { model: models.iter().find(|(a, _)| *a == address).map(|(_, m)| *m), ..pad })
        .collect()
}

/// Decide se avisa agora. `warned` guarda o limiar já avisado, para cada um aparecer uma vez só.
pub fn next_alert(warned: u8, battery: Option<Battery>) -> (Option<u8>, u8) {
    let Some(Battery { state: PowerState::Battery, percent: Some(percent) }) = battery else {
        return (None, NOT_WARNED);
    };
    if percent > REARM_ABOVE {
        return (None, NOT_WARNED);
    }
    for t in THRESHOLDS {
        if percent <= t {
            return if warned > t { (Some(t), t) } else { (None, warned) };
        }
    }
    (None, warned)
}

/// Guarda e envia o valor novo quando ele muda; avisa quando a bateria fica baixa. `warned` é o do
/// controle em uso; sem ele, só atualiza a tela.
pub fn update(app: &AppHandle, battery: Option<Battery>, warned: Option<&mut u8>) {
    let changed = {
        let mut current = CURRENT.lock().unwrap();
        let changed = *current != battery;
        *current = battery;
        changed
    };
    if changed {
        let _ = app.emit("battery", battery);
    }
    let Some(warned) = warned else { return };
    let (alert, next) = next_alert(*warned, battery);
    *warned = next;
    if alert.is_some() {
        let percent = battery.and_then(|b| b.percent).unwrap_or(0);
        warn_low(app, percent);
    }
}

fn warn_low(app: &AppHandle, percent: u8) {
    play_chime(false);
    if crate::input::mode() == crate::input::Mode::Launcher {
        let _ = app.emit_to("main", "battery-low", percent);
    } else {
        // Com jogo aberto ou no modo desktop, o launcher não está à vista.
        let app = app.clone();
        std::thread::spawn(move || show_toast(&app, &format!("toast-{percent}")));
    }
}

const TOAST: &str = "toast";
const TOAST_SECS: u64 = 6;

/// Janela pequena por cima do jogo, que não rouba o foco nem recebe cliques.
/// `hash` diz à página qual aviso mostrar (veja `main.tsx`).
pub fn show_toast(app: &AppHandle, hash: &str) {
    use windows::Win32::Foundation::HWND;
    use windows::Win32::UI::WindowsAndMessaging::*;

    if let Some(old) = app.get_webview_window(TOAST) {
        let _ = old.destroy();
    }
    let Ok(window) = WebviewWindowBuilder::new(app, TOAST, WebviewUrl::App(format!("index.html#{hash}").into()))
        .title("Sofa - aviso")
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .visible(false)
        .background_color(tauri::window::Color(26, 34, 80, 255))
        .build()
    else {
        return;
    };
    let _ = window.set_ignore_cursor_events(true);
    let Some(monitor) = crate::display::chosen(app) else { return };
    let scale = monitor.scale_factor();
    let (mw, mx, my) = (monitor.size().width as i32, monitor.position().x, monitor.position().y);
    let (w, h, margin) = ((420.0 * scale) as i32, (96.0 * scale) as i32, (32.0 * scale) as i32);
    // Dá tempo da página carregar, para não aparecer um retângulo vazio.
    std::thread::sleep(std::time::Duration::from_millis(400));
    if let Ok(raw) = window.hwnd() {
        unsafe {
            let hwnd = HWND(raw.0 as _);
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE.0 | WS_EX_TOOLWINDOW.0) as isize);
            let _ = SetWindowPos(hwnd, Some(HWND_TOPMOST), mx + mw - w - margin, my + margin, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW);
        }
    }
    std::thread::sleep(std::time::Duration::from_secs(TOAST_SECS));
    let _ = window.destroy();
}

/// Dois tons curtos e baixos: descendo para alerta, subindo para boa notícia.
fn chime_wav(rising: bool) -> Vec<u8> {
    const RATE: u32 = 22050;
    let mut samples: Vec<i16> = Vec::new();
    let mut tone = |freq: f32, ms: u32| {
        let n = RATE * ms / 1000;
        for i in 0..n {
            let t = i as f32 / RATE as f32;
            let attack = (i as f32 / (RATE as f32 * 0.01)).min(1.0);
            let release = ((n - i) as f32 / (n as f32 * 0.6)).min(1.0);
            let v = (t * freq * std::f32::consts::TAU).sin() * 0.22 * attack * release;
            samples.push((v * i16::MAX as f32) as i16);
        }
    };
    let (first, second) = if rising { (660.0, 880.0) } else { (880.0, 660.0) };
    tone(first, 130);
    tone(0.0, 50);
    tone(second, 200);

    let data_len = (samples.len() * 2) as u32;
    let mut wav = Vec::with_capacity(44 + data_len as usize);
    wav.extend_from_slice(b"RIFF");
    wav.extend_from_slice(&(36 + data_len).to_le_bytes());
    wav.extend_from_slice(b"WAVEfmt ");
    wav.extend_from_slice(&16u32.to_le_bytes());
    wav.extend_from_slice(&1u16.to_le_bytes()); // PCM
    wav.extend_from_slice(&1u16.to_le_bytes()); // mono
    wav.extend_from_slice(&RATE.to_le_bytes());
    wav.extend_from_slice(&(RATE * 2).to_le_bytes());
    wav.extend_from_slice(&2u16.to_le_bytes());
    wav.extend_from_slice(&16u16.to_le_bytes());
    wav.extend_from_slice(b"data");
    wav.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        wav.extend_from_slice(&s.to_le_bytes());
    }
    wav
}

pub fn play_chime(rising: bool) {
    use windows::Win32::Media::Audio::{PlaySoundW, SND_ASYNC, SND_MEMORY, SND_NODEFAULT};
    // O som toca de forma assíncrona; os dados precisam viver até o fim.
    static ALERT: OnceLock<Vec<u8>> = OnceLock::new();
    static GOOD: OnceLock<Vec<u8>> = OnceLock::new();
    let wav = if rising { GOOD.get_or_init(|| chime_wav(true)) } else { ALERT.get_or_init(|| chime_wav(false)) };
    unsafe {
        let _ = PlaySoundW(windows::core::PCWSTR(wav.as_ptr() as *const u16), None, SND_MEMORY | SND_ASYNC | SND_NODEFAULT);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const fn on_battery(p: u8) -> Option<Battery> {
        Some(Battery { state: PowerState::Battery, percent: Some(p) })
    }

    /// Diagnóstico com o controle real: `cargo test bluetooth_real -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn bluetooth_real() {
        let start = std::time::Instant::now();
        let pads = paired_gamepads();
        println!("LEITURA EM {:?}", start.elapsed());
        for pad in pads {
            println!("PAREADO {pad:x?} ({:?}%)", pad.percent);
        }
    }

    const OLD: Model = (0x045e, 0x0b13, 0x0515);
    const NEW: Model = (0x045e, 0x0b13, 0x0509);

    const fn paired(connected: bool, percent: Option<u8>, model: Option<Model>) -> Paired {
        Paired { connected, percent, model }
    }

    #[test]
    fn ignora_a_leitura_antiga_de_um_controle_desligado() {
        let pads = [paired(false, Some(80), Some(OLD)), paired(true, Some(94), Some(NEW))];
        assert_eq!(percent_in_use(&pads, NEW), Some(94));
        assert_eq!(percent_in_use(&pads[..1], NEW), None);
        assert_eq!(percent_in_use(&pads[..1], OLD), None);
        assert_eq!(percent_in_use(&[], NEW), None);
    }

    #[test]
    fn com_dois_ligados_vale_o_que_esta_em_uso() {
        let pads = [paired(true, Some(80), Some(OLD)), paired(true, Some(94), Some(NEW))];
        assert_eq!(percent_in_use(&pads, OLD), Some(80));
        assert_eq!(percent_in_use(&pads, NEW), Some(94));
        // Firmware desconhecido: não dá para separar os dois.
        assert_eq!(percent_in_use(&pads, (0x045e, 0x0b13, 0)), Some(80));
        // O controle em uso ainda não informou: a bateria do outro não serve.
        let waiting = [pads[0], paired(true, None, Some(NEW))];
        assert_eq!(percent_in_use(&waiting, NEW), None);
        // Sem o modelo na lista, vale o que estiver ligado.
        assert_eq!(percent_in_use(&[paired(true, Some(50), None)], NEW), Some(50));
    }

    #[test]
    fn le_o_modelo_no_identificador() {
        let service = r"BTHLEDEVICE\{0000180F-0000-1000-8000-00805F9B34FB}_DEV_VID&02045E_PID&0B13_REV&0509_AABBCCDDEEFF\8&CCDC8F2&3&0012";
        assert_eq!(service_model(service), Some(("AABBCCDDEEFF", NEW)));
        let device = r"BTHLE\DEV_AABBCCDDEEFF\7&B3394D5&0&AABBCCDDEEFF";
        assert_eq!(address_after(device, r"\DEV_"), Some("AABBCCDDEEFF"));
        for other in [device, r"BTH\MS_BTHLE\6&17F7602&0&3", r"BTHENUM\{0000110E-0000-1000-8000-00805F9B34FB}_VID&0001000A_PID&0161\7&33B348", "_REV&05"] {
            assert_eq!(service_model(other), None, "{other}");
        }
    }

    #[test]
    fn traduz_estados_do_sdl() {
        assert_eq!(from_sdl(1, 55), on_battery(55));
        assert_eq!(from_sdl(3, 40).unwrap().state, PowerState::Charging);
        assert_eq!(from_sdl(2, -1), Some(Battery { state: PowerState::Wired, percent: None }));
        assert_eq!(from_sdl(0, 50), None, "desconhecido fica para a leitura do Bluetooth");
        assert_eq!(from_sdl(-1, 50), None);
    }

    #[test]
    fn reconhece_controles_pelo_nome() {
        for name in ["Xbox Wireless Controller", "Pro Controller", "DualSense Wireless Controller", "Joy-Con (L)", "8BitDo Gamepad"] {
            assert!(looks_like_gamepad(name), "{name}");
        }
        for name in ["JBL Tune 510BT", "Teclado Logitech", "Mouse MX"] {
            assert!(!looks_like_gamepad(name), "{name}");
        }
    }

    #[test]
    fn sem_leitura_nao_avisa() {
        let unknown = Some(Battery { state: PowerState::Unknown, percent: None });
        assert_eq!(next_alert(NOT_WARNED, unknown), (None, NOT_WARNED));
    }

    #[test]
    fn avisa_uma_vez_em_cada_limiar() {
        let (a, w) = next_alert(NOT_WARNED, on_battery(30));
        assert_eq!((a, w), (None, NOT_WARNED));
        let (a, w) = next_alert(w, on_battery(20));
        assert_eq!(a, Some(20));
        let (a, w) = next_alert(w, on_battery(18));
        assert_eq!(a, None, "não repete no mesmo limiar");
        let (a, w) = next_alert(w, on_battery(10));
        assert_eq!(a, Some(10));
        let (a, _) = next_alert(w, on_battery(5));
        assert_eq!(a, None);
    }

    #[test]
    fn queda_direto_para_o_minimo_avisa_uma_vez() {
        let (a, w) = next_alert(NOT_WARNED, on_battery(8));
        assert_eq!(a, Some(10));
        assert_eq!(next_alert(w, on_battery(7)).0, None);
    }

    #[test]
    fn carregar_rearma_o_aviso() {
        let (_, w) = next_alert(NOT_WARNED, on_battery(15));
        let charging = Some(Battery { state: PowerState::Charging, percent: Some(16) });
        let (a, w) = next_alert(w, charging);
        assert_eq!((a, w), (None, NOT_WARNED));
        assert_eq!(next_alert(w, on_battery(15)).0, Some(20));
    }

    #[test]
    fn oscilar_perto_do_limiar_nao_repete() {
        let (_, w) = next_alert(NOT_WARNED, on_battery(20));
        let (a, w) = next_alert(w, on_battery(22));
        assert_eq!(a, None);
        assert_eq!(next_alert(w, on_battery(20)).0, None);
    }

    #[test]
    fn som_e_um_wav_valido() {
        let wav = chime_wav(true);
        assert_eq!(&wav[0..4], b"RIFF");
        assert_eq!(&wav[8..12], b"WAVE");
        let data_len = u32::from_le_bytes(wav[40..44].try_into().unwrap()) as usize;
        assert_eq!(wav.len(), 44 + data_len);
    }
}
