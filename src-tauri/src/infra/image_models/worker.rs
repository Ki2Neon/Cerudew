//! A private Windows child process owns the DirectML session. An unavailable
//! provider, device removal or a native driver failure can only interrupt this
//! request. No document path or editable state crosses the pipe.
use super::load;
use crate::infra::workspace::error;
use cerudew_image::cutout;
use image::{GrayImage, RgbaImage};
use std::{
    io::{Read, Write},
    os::windows::process::CommandExt,
    process::{Child, Command, Stdio},
    sync::mpsc,
    time::{Duration, Instant},
};
const FLAG: &str = "--cerudew-image-worker";
const SIDE: u32 = cutout::INPUT_SIDE;
const PIXELS: usize = (SIDE * SIDE) as usize;
const READY: u8 = 0x4b;
const OK: u8 = 0;
const EMPTY: u8 = 1;

pub(crate) fn requested() -> bool {
    std::env::args_os()
        .skip(1)
        .eq([std::ffi::OsString::from(FLAG)])
}
pub(crate) fn serve() -> Result<(), String> {
    let dir = std::env::current_exe()
        .map_err(error)?
        .parent()
        .ok_or("invalid_path")?
        .join("image-models");
    let engine = load(&dir, Some(&dir), true)?;
    let mut output = std::io::stdout().lock();
    let mut input = std::io::stdin().lock();
    output.write_all(&[READY]).map_err(error)?;
    output.flush().map_err(error)?;
    let mut frame = RgbaImage::new(SIDE, SIDE);
    while input.read_exact(frame.as_mut()).is_ok() {
        let result = cutout::segment(&frame, &engine, || Ok(()));
        // Leave no previous input in the reusable pipe buffer while idle.
        frame.as_mut().fill(0);
        match result {
            Ok(mask) => {
                output.write_all(&[OK]).map_err(error)?;
                output.write_all(mask.as_raw()).map_err(error)?;
            }
            Err(e) if e == "no_subject" => output.write_all(&[EMPTY]).map_err(error)?,
            Err(e) => return Err(e),
        }
        output.flush().map_err(error)?;
    }
    Ok(())
}

pub(super) struct Worker {
    child: Child,
    first: bool,
}
impl Worker {
    pub fn spawn() -> Result<Self, String> {
        let child = Command::new(std::env::current_exe().map_err(error)?)
            .arg(FLAG)
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(error)?;
        if cfg!(any(debug_assertions, feature = "e2e")) {
            eprintln!("[cerudew:image] worker started pid={}", child.id());
        }
        Ok(Self { child, first: true })
    }
    pub fn infer(
        &mut self,
        input: &RgbaImage,
        check: &impl Fn() -> Result<(), String>,
    ) -> Result<GrayImage, String> {
        let first = std::mem::take(&mut self.first);
        let mut tx = self.child.stdin.take().ok_or("worker_closed")?;
        let mut rx = self.child.stdout.take().ok_or("worker_closed")?;
        let result = std::thread::scope(|scope| {
            let (send, recv) = mpsc::sync_channel(1);
            let (tx, rx) = (&mut tx, &mut rx);
            scope.spawn(move || {
                let mut transfer = || -> Result<GrayImage, String> {
                    // Resize on the host while the child is still opening the
                    // model, including a cold click before preloading starts.
                    let frame = cutout::resize_input(input);
                    let mut status = [0];
                    if first {
                        rx.read_exact(&mut status).map_err(error)?;
                        if status[0] != READY {
                            return Err("worker_init".into());
                        }
                    }
                    tx.write_all(frame.as_raw()).map_err(error)?;
                    tx.flush().map_err(error)?;
                    rx.read_exact(&mut status).map_err(error)?;
                    match status[0] {
                        OK => {
                            let mut pixels = vec![0; PIXELS];
                            rx.read_exact(&mut pixels).map_err(error)?;
                            GrayImage::from_raw(SIDE, SIDE, pixels)
                                .ok_or_else(|| "invalid_mask".into())
                        }
                        EMPTY => Err("no_subject".into()),
                        _ => Err("worker_response".into()),
                    }
                };
                let _ = send.send(transfer());
            });
            let deadline = Instant::now() + Duration::from_secs(120);
            loop {
                match recv.recv_timeout(Duration::from_millis(100)) {
                    Ok(result) => break result,
                    Err(mpsc::RecvTimeoutError::Timeout) if Instant::now() < deadline => {
                        if let Err(e) = check() {
                            let _ = self.child.kill();
                            break Err(e);
                        }
                    }
                    _ => {
                        let _ = self.child.kill();
                        break Err("worker_timeout".into());
                    }
                }
            }
        });
        self.child.stdin = Some(tx);
        self.child.stdout = Some(rx);
        result
    }
}
impl Drop for Worker {
    fn drop(&mut self) {
        self.child.stdin.take();
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}
