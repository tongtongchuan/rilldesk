#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod workspace;

use serde::Serialize;
use serde_json::Value;
use std::{
    io::{BufRead, BufReader, Write},
    process::{Child, ChildStdin, Command, Stdio},
    sync::{
        Arc, Mutex,
        atomic::{AtomicBool, Ordering},
    },
    thread,
};
use tauri::{Manager, RunEvent, State, ipc::Channel};

#[derive(Default)]
struct CodexProcess(Mutex<Option<Connection>>);

struct Connection {
    generation: u32,
    child: Child,
    stdin: ChildStdin,
    stopping: Arc<AtomicBool>,
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.stopping.store(true, Ordering::Relaxed);
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

#[derive(Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
enum ServerOutput {
    Message { message: Value },
    Closed { reason: String },
}

#[tauri::command]
fn start_codex(
    binary: String,
    generation: u32,
    output: Channel<ServerOutput>,
    process: State<'_, CodexProcess>,
) -> Result<(), String> {
    let mut connection = process.0.lock().map_err(|error| error.to_string())?;
    drop(connection.take());

    let mut child = Command::new(&binary)
        .args(["app-server", "--listen", "stdio://"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .map_err(|error| format!("无法启动 {binary}: {error}"))?;

    let stdin = child.stdin.take().expect("child stdin is piped");
    let stdout = child.stdout.take().expect("child stdout is piped");
    let stopping = Arc::new(AtomicBool::new(false));
    let reader_stopping = Arc::clone(&stopping);

    *connection = Some(Connection {
        generation,
        child,
        stdin,
        stopping,
    });

    if let Err(error) = thread::Builder::new()
        .name("codex-stdout".into())
        .spawn(move || {
            let mut reason = "Codex App Server 已退出。".to_owned();

            for line in BufReader::new(stdout).lines() {
                match line {
                    Ok(line) => {
                        if let Ok(message) = serde_json::from_str(&line)
                            && output.send(ServerOutput::Message { message }).is_err()
                        {
                            return;
                        }
                    }
                    Err(error) => {
                        reason = format!("无法读取 Codex 输出: {error}");
                        break;
                    }
                }
            }

            if !reader_stopping.load(Ordering::Relaxed) {
                let _ = output.send(ServerOutput::Closed { reason });
            }
        })
    {
        drop(connection.take());
        return Err(error.to_string());
    }

    Ok(())
}

#[tauri::command]
fn send_codex(
    generation: u32,
    message: Value,
    process: State<'_, CodexProcess>,
) -> Result<(), String> {
    let mut connection = process.0.lock().map_err(|error| error.to_string())?;
    let connection = connection
        .as_mut()
        .filter(|connection| connection.generation == generation)
        .ok_or("Codex App Server 未连接。")?;

    let mut line = serde_json::to_vec(&message).map_err(|error| error.to_string())?;
    line.push(b'\n');
    connection
        .stdin
        .write_all(&line)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn stop_codex(generation: u32, process: State<'_, CodexProcess>) -> Result<(), String> {
    let mut connection = process.0.lock().map_err(|error| error.to_string())?;
    if connection
        .as_ref()
        .is_some_and(|value| value.generation == generation)
    {
        drop(connection.take());
    }
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(CodexProcess::default())
        .invoke_handler(tauri::generate_handler![
            start_codex,
            send_codex,
            stop_codex,
            workspace::workspace_paths
        ])
        .build(tauri::generate_context!())
        .expect("failed to build desktop app")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                if let Ok(mut connection) = app.state::<CodexProcess>().0.lock() {
                    drop(connection.take());
                }
            }
        });
}
