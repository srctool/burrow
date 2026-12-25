// THROWAWAY spikes. Works only on files it creates itself.
use std::fs::{self, File};
use std::io::{Read, Write};
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

const TAGS: &str = "com.apple.metadata:_kMDItemUserTags";

fn chunked(from: &Path, to: &Path, pause: &AtomicBool, done: &AtomicU64) -> std::io::Result<()> {
    let (mut a, mut b) = (File::open(from)?, File::options().write(true).create_new(true).open(to)?);
    let mut buf = vec![0u8; 1 << 20];
    loop {
        while pause.load(Ordering::Relaxed) { std::thread::sleep(Duration::from_millis(10)); }
        let n = a.read(&mut buf)?;
        if n == 0 { break; }
        b.write_all(&buf[..n])?;
        done.fetch_add(n as u64, Ordering::Relaxed);
    }
    let m = a.metadata()?;
    for name in xattr::list(from)? {
        if let Some(v) = xattr::get(from, &name)? { xattr::set(to, &name, &v)?; }
    }
    b.set_permissions(m.permissions())?;
    b.set_times(fs::FileTimes::new().set_modified(m.modified()?).set_accessed(m.accessed()?))?;
    Ok(())
}

fn describe(p: &Path) -> std::io::Result<String> {
    let m = fs::metadata(p)?;
    let x: Vec<_> = xattr::list(p)?.map(|n| n.to_string_lossy().into_owned()).collect();
    Ok(format!("len={} blocks={} mode={:o} mtime={}.{} birth={:?} xattrs={x:?}", m.len(), m.blocks(), m.mode() & 0o777, m.mtime(), m.mtime_nsec(), m.created()?.duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs())))
}

fn s2(dir: &Path) -> std::io::Result<()> {
    let src = dir.join("big.bin");
    let block: Vec<u8> = (0..1 << 20).map(|i: u32| (i.wrapping_mul(2654435761) >> 13) as u8).collect();
    let mut f = File::create(&src)?;
    for _ in 0..1024 { f.write_all(&block)?; }
    f.sync_all()?;
    xattr::set(&src, "com.example.spike", b"hello")?;
    fs::set_permissions(&src, fs::Permissions::from_mode(0o640))?;
    filetime::set_file_mtime(&src, filetime::FileTime::from_unix_time(1_600_000_000, 123))?;
    std::thread::sleep(Duration::from_secs(2));
    println!("source : {}", describe(&src)?);

    let t = Instant::now();
    fs::copy(&src, dir.join("std.bin"))?;
    println!("fs::copy {:?} : {}", t.elapsed(), describe(&dir.join("std.bin"))?);

    let (pause, done) = (Arc::new(AtomicBool::new(false)), Arc::new(AtomicU64::new(0)));
    let (p, d, s, to) = (pause.clone(), done.clone(), src.clone(), dir.join("chunk.bin"));
    let t = Instant::now();
    let job = std::thread::spawn(move || chunked(&s, &to, &p, &d));
    while done.load(Ordering::Relaxed) < 100 << 20 && !job.is_finished() { std::thread::sleep(Duration::from_millis(1)); }
    pause.store(true, Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(200));
    let held = done.load(Ordering::Relaxed);
    std::thread::sleep(Duration::from_millis(500));
    println!("paused: moved {} bytes in the 500 ms after a 200 ms settle", done.load(Ordering::Relaxed) - held);
    pause.store(false, Ordering::Relaxed);
    job.join().expect("thread")?;
    println!("chunked {:?} (incl. 700 ms pause) : {}", t.elapsed(), describe(&dir.join("chunk.bin"))?);

    let sparse = dir.join("sparse.bin");
    File::create(&sparse)?.set_len(256 << 20)?;
    fs::copy(&sparse, dir.join("sparse.std"))?;
    chunked(&sparse, &dir.join("sparse.chunk"), &AtomicBool::new(false), &AtomicU64::new(0))?;
    for n in ["sparse.bin", "sparse.std", "sparse.chunk"] { println!("{n}: blocks={}", fs::metadata(dir.join(n))?.blocks()); }
    Ok(())
}

fn trash(p: &Path) -> Result<PathBuf, String> {
    use objc2::rc::Retained;
    use objc2_foundation::{NSFileManager, NSString, NSURL};
    let url = NSURL::fileURLWithPath(&NSString::from_str(&p.to_string_lossy()));
    let mut out: Option<Retained<NSURL>> = None;
    NSFileManager::defaultManager()
        .trashItemAtURL_resultingItemURL_error(&url, Some(&mut out))
        .map_err(|e| e.localizedDescription().to_string())?;
    out.and_then(|u| u.path()).map(|s| PathBuf::from(s.to_string())).ok_or("no resulting URL".into())
}

fn s3(dir: &Path) -> std::io::Result<()> {
    let file = dir.join("burrow-spike-file.txt");
    let folder = dir.join("burrow-spike-folder");
    fs::write(&file, "x")?;
    fs::create_dir(&folder)?;
    fs::write(folder.join("inner"), "y")?;
    for p in [&file, &folder] {
        match trash(p) {
            Ok(at) => {
                let back = fs::rename(&at, p);
                println!("trashed to {} ; restored: {:?} ; exists: {}", at.display(), back.map_err(|e| e.to_string()), p.exists());
            }
            Err(e) => println!("trash failed: {e}"),
        }
    }
    Ok(())
}

fn s5(dir: &Path) -> Result<(), Box<dyn std::error::Error>> {
    let f = dir.join("tagged.txt");
    fs::write(&f, "tagged")?;
    let tags = plist::Value::Array(vec!["Red\n6".into(), "burrow-spike".into()]);
    let mut bytes = Vec::new();
    tags.to_writer_binary(&mut bytes)?;
    xattr::set(&f, TAGS, &bytes)?;
    let read = plist::Value::from_reader(std::io::Cursor::new(xattr::get(&f, TAGS)?.ok_or("missing")?))?;
    println!("read back: {read:?}");
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::Builder::new().prefix("burrow-spike-").tempdir()?;
    println!("--- S2"); s2(dir.path())?;
    println!("--- S3"); s3(dir.path())?;
    println!("--- S5"); s5(dir.path())?;
    // A second tagged file is left beside the spike for a by-hand look in Finder.
    s5(Path::new("."))?;
    Ok(())
}
