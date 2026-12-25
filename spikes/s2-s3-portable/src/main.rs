// THROWAWAY spikes S2 and S3. Works only on files it creates itself.
use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::Path;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

fn chunked(from: &Path, to: &Path, pause: &AtomicBool, done: &AtomicU64) -> std::io::Result<()> {
    let (mut a, mut b) = (File::open(from)?, File::options().write(true).create_new(true).open(to)?);
    let mut buf = vec![0u8; 1 << 20];
    loop {
        while pause.load(Ordering::Relaxed) {
            std::thread::sleep(Duration::from_millis(10));
        }
        let n = a.read(&mut buf)?;
        if n == 0 {
            break;
        }
        b.write_all(&buf[..n])?;
        done.fetch_add(n as u64, Ordering::Relaxed);
    }
    let m = a.metadata()?;
    #[cfg(unix)]
    for name in xattr::list(from)? {
        if let Some(value) = xattr::get(from, &name)? {
            xattr::set(to, &name, &value)?;
        }
    }
    b.set_permissions(m.permissions())?;
    b.set_times(fs::FileTimes::new().set_modified(m.modified()?))?;
    Ok(())
}

/// What a copy should keep, beyond the bytes.
fn extra(p: &Path) -> String {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        let value = xattr::get(p, "user.spike").ok().flatten();
        let blocks = fs::metadata(p).map(|m| m.blocks()).unwrap_or(0);
        format!("xattr={value:?} blocks={blocks}")
    }
    #[cfg(windows)]
    {
        let stream = fs::read_to_string(format!("{}:spike", p.display())).ok();
        format!("alternate stream={stream:?}")
    }
}

fn s2(dir: &Path) -> std::io::Result<()> {
    let src = dir.join("big.bin");
    let block = vec![7u8; 1 << 20];
    let mut f = File::create(&src)?;
    for _ in 0..512 {
        f.write_all(&block)?;
    }
    drop(f);
    #[cfg(unix)]
    xattr::set(&src, "user.spike", b"hello")?;
    #[cfg(windows)]
    fs::write(format!("{}:spike", src.display()), "hello")?;
    println!("source : {}", extra(&src));

    let t = Instant::now();
    fs::copy(&src, dir.join("std.bin"))?;
    println!("fs::copy {:?} : {}", t.elapsed(), extra(&dir.join("std.bin")));

    let (pause, done) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicU64::new(0)));
    let (p, d, s, to) = (pause.clone(), done.clone(), src.clone(), dir.join("chunk.bin"));
    let job = std::thread::spawn(move || chunked(&s, &to, &p, &d));
    while done.load(Ordering::Relaxed) < 50 << 20 && !job.is_finished() {
        std::thread::sleep(Duration::from_millis(1));
    }
    pause.store(true, Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(200));
    let held = done.load(Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(500));
    println!(
        "paused at {} MB: moved {} bytes more in 500 ms",
        held >> 20,
        done.load(Ordering::Relaxed) - held
    );
    pause.store(false, Ordering::Relaxed);
    job.join().expect("thread")?;
    println!("chunked : {}", extra(&dir.join("chunk.bin")));

    File::create(dir.join("sparse.bin"))?.set_len(256 << 20)?;
    fs::copy(dir.join("sparse.bin"), dir.join("sparse.std"))?;
    chunked(&dir.join("sparse.bin"), &dir.join("sparse.chunk"), &AtomicBool::new(false), &AtomicU64::new(0))?;
    for n in ["sparse.bin", "sparse.std", "sparse.chunk"] {
        println!("{n}: {}", extra(&dir.join(n)));
    }
    Ok(())
}

#[cfg(any(windows, target_os = "linux"))]
fn s3(dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let file = dir.join("burrow-spike-file.txt");
    let folder = dir.join("burrow-spike-folder");
    fs::write(&file, "x")?;
    fs::create_dir(&folder)?;
    fs::write(folder.join("inner"), "y")?;
    for p in [&file, &folder] {
        trash::delete(p)?;
        let name = p.file_name().ok_or("no name")?;
        let item = trash::os_limited::list()?
            .into_iter()
            .find(|i| i.name == name)
            .ok_or("not found in the Trash")?;
        trash::os_limited::restore_all([item])?;
        println!("trashed and restored {name:?}: exists {}", p.exists());
    }
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    // Inside the home folder: a Linux temporary folder is often another file system.
    let home = std::env::var_os("HOME").or_else(|| std::env::var_os("USERPROFILE")).ok_or("no home")?;
    let dir = tempfile::Builder::new().prefix("burrow-spike-").tempdir_in(home)?;
    println!("--- S2");
    s2(dir.path())?;
    println!("--- S3");
    #[cfg(any(windows, target_os = "linux"))]
    s3(dir.path())?;
    Ok(())
}
