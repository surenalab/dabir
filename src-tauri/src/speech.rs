//! Speech to text on this machine, with TinyASR (`src-tauri/tinyasr`) and its English model, which Dabir
//! fetches when the author turns speech on. Sound is never written to disk and never leaves the computer.
//!
//! The listening runs in a second copy of this program (`--listen`): a release build aborts on any panic, and
//! a recogniser that trips over a recording must not take the open paper with it. The memory goes with it too.

use sha2::{Digest, Sha256};
use std::io::{Read, Write};
use std::path::Path;
use std::process::Stdio;

const FROM: &str = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/688bb321efd4609a4ff1378647faba0a6ce4e48e/models";
const MODEL: &str = "en-ru-uk.tzf";
const VAD: &str = "silero_vad.onnx";
/// Each file as published (`.gz`) and its SHA-256.
const FILES: [(&str, &str); 2] = [
    (
        MODEL,
        "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
    ),
    (
        VAD,
        "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
    ),
];

const RATE: usize = 16_000;
/// Silence before the first word, in ms; `None` is the recording as it came. The model hears a short phrase
/// differently from each start, so it listens from five, and the agent gets them all. One second did best.
const STARTS: [Option<usize>; 5] = [Some(1000), None, Some(300), Some(500), Some(700)];

pub fn ready(dir: &Path) -> bool {
    FILES.iter().all(|(name, _)| dir.join(name).is_file())
}

/// Fetch and unpack the model. Nothing is kept unless it is byte for byte the file Dabir was tested with.
pub fn install(report: crate::setup::Report, dir: &Path) -> Result<(), String> {
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    for (name, sum) in FILES {
        if dir.join(name).is_file() {
            continue;
        }
        let gz = crate::setup::download(
            report,
            "speech",
            "the speech model",
            &format!("{FROM}/{name}.gz"),
        )?;
        let bytes = unpack(&gz, sum)?;
        let part = dir.join(format!("{name}.part"));
        std::fs::write(&part, bytes).map_err(|e| e.to_string())?;
        std::fs::rename(&part, dir.join(name)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn unpack(gz: &[u8], sum: &str) -> Result<Vec<u8>, String> {
    let got: String = Sha256::digest(gz)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if got != sum {
        return Err("The speech model arrived damaged. Try again.".into());
    }
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(gz)
        .read_to_end(&mut out)
        .map_err(|e| e.to_string())?;
    Ok(out)
}

/// What was said, best listen first, then the other listens that heard something else. Empty when nobody spoke.
/// `sound`: 16 kHz mono f32, little endian. `phrases`: words of the paper to listen for.
pub fn listen(dir: &Path, sound: &[u8], phrases: &str) -> Result<Vec<String>, String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut child = crate::spawn::tool(exe)
        .arg("--listen")
        .arg(dir)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| e.to_string())?;
    let mut to = child.stdin.take().ok_or("no pipe to the recogniser")?;
    // A helper that died early closes the pipe; its exit status below says so better than the write does.
    let _ = to
        .write_all(&(phrases.len() as u32).to_le_bytes())
        .and_then(|_| to.write_all(phrases.as_bytes()))
        .and_then(|_| to.write_all(sound));
    drop(to);
    let out = child.wait_with_output().map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err("The speech recogniser stopped on that recording. Say it again.".into());
    }
    serde_json::from_slice(&out.stdout).map_err(|e| e.to_string())
}

/// The other end of `listen`: `dabir --listen <dir>`.
pub fn cli(args: &[String]) -> i32 {
    let heard = args
        .first()
        .ok_or("no folder".to_string())
        .and_then(|dir| hear(Path::new(dir)));
    match heard {
        Ok(h) => {
            print!("{}", serde_json::json!(h));
            0
        }
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

fn hear(dir: &Path) -> Result<Vec<String>, String> {
    let mut input = Vec::new();
    std::io::stdin()
        .read_to_end(&mut input)
        .map_err(|e| e.to_string())?;
    let (len, rest) = input.split_first_chunk::<4>().ok_or("no input")?;
    let (phrases, sound) = rest
        .split_at_checked(u32::from_le_bytes(*len) as usize)
        .ok_or("short input")?;
    let phrases: Vec<String> = serde_json::from_slice(phrases).map_err(|e| e.to_string())?;
    let phrases: Vec<&str> = phrases.iter().map(String::as_str).collect();
    let sound: Vec<f32> = sound
        .as_chunks::<4>()
        .0
        .iter()
        .map(|b| f32::from_le_bytes(*b))
        .collect();
    let models = tinyasr::Models::load_file(dir.join(MODEL), dir.join(VAD))?;
    let listens = std::thread::scope(|s| {
        let each = STARTS.map(|lead| {
            let (models, phrases, sound) = (&models, &phrases, &sound);
            s.spawn(move || -> Result<String, String> {
                let mut t = tinyasr::Transcription::new(models, "en", tinyasr::DEFAULT_BEAM)?;
                t.set_context_phrases(phrases, 0.0);
                t.push(&from(sound, lead));
                t.finish();
                let words: Vec<String> = t.by_ref().flatten().map(|w| w.text).collect();
                Ok(words.join(" "))
            })
        });
        each.map(|t| {
            t.join()
                .unwrap_or_else(|_| Err("a listen failed".to_string()))
        })
    });
    let mut out: Vec<String> = Vec::new();
    for text in listens {
        let text = text?;
        if !text.is_empty() && !out.contains(&text) {
            out.push(text);
        }
    }
    Ok(out)
}

/// The recording with `lead` ms before its first loud moment, cut or filled with silence.
fn from(sound: &[f32], lead: Option<usize>) -> Vec<f32> {
    let Some(lead) = lead.map(|ms| ms * RATE / 1000) else {
        return sound.to_vec();
    };
    let peak = sound.iter().fold(0f32, |p, x| p.max(x.abs()));
    let start = sound.iter().position(|x| x.abs() > peak * 0.15);
    let start = start.unwrap_or(0);
    let mut out = vec![0.0; lead.saturating_sub(start)];
    out.extend_from_slice(&sound[start.saturating_sub(lead)..]);
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_start_is_cut_or_filled_to_its_length() {
        let mut sound = vec![0.0; 800];
        sound.extend([0.5; 1600]);
        // 50 ms of silence came with it: 300 ms adds 250, 10 ms cuts 40, and the speech itself stays whole.
        for (lead, silence) in [(Some(300), 4800), (Some(10), 160), (None, 800)] {
            let out = from(&sound, lead);
            assert_eq!(out.len(), silence + 1600, "{lead:?}");
            assert!(out[..silence].iter().all(|x| *x == 0.0) && out[silence] == 0.5);
        }
        assert_eq!(from(&[], Some(10)).len(), 160);
    }

    #[test]
    fn a_damaged_model_is_refused() {
        let mut gz = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::fast());
        gz.write_all(b"weights").unwrap();
        let gz = gz.finish().unwrap();
        let sum: String = Sha256::digest(&gz)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(unpack(&gz, &sum).unwrap(), b"weights");
        assert!(unpack(&gz[1..], &sum).is_err());
    }
}
