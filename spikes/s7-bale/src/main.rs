// THROWAWAY spike S7: list an archive, then extract one entry only.
use bale_core::control::Control;
use bale_core::extract::{Answer, Reply, Selection, extract};
use bale_core::formats::{self, Entry, Format, WriteOptions};
use bale_core::safety::Limits;
use std::path::Path;

fn one(archive: &Path, pick: Option<&str>) -> bale_core::Result<()> {
    let packed = std::fs::metadata(archive)?.len();
    let entries = formats::open(archive, None)?.entries()?;
    let pick = match pick {
        Some(p) => p.to_string(),
        None => entries.iter().find(|e| e.kind == formats::EntryKind::File).map(|e| e.path.clone()).unwrap_or_default(),
    };
    let out = tempfile::tempdir()?;
    let t = std::time::Instant::now();
    let report = extract(
        formats::open(archive, None)?.as_mut(),
        packed,
        out.path(),
        &Selection::Paths(vec![pick.clone()]),
        &Limits::default(),
        &mut |_| Reply { answer: Answer::Skip, apply_to_all: true },
        &Control::default(),
    )?;
    println!("{:?}: {} entries, picked {pick:?}, written {}, {:?}", archive.file_name(), entries.len(), report.written, t.elapsed());
    Ok(())
}

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = tempfile::tempdir()?;
    for (name, format) in [("a.zip", Format::Zip), ("a.7z", Format::SevenZ)] {
        let path = dir.path().join(name);
        let mut w = formats::create(&path, format, &WriteOptions::default())?;
        for i in 0..200 {
            let data = vec![(i % 251) as u8; 256 * 1024];
            w.add(&Entry::file(&format!("d/f{i:03}.bin"), data.len() as u64), &mut data.as_slice())?;
        }
        w.finish()?;
        // zeros-like data trips the bomb guard, which is Bale working as designed
        for pick in ["d/f000.bin", "d/f199.bin"] {
            if let Err(e) = one(&path, Some(pick)) { println!("{name}: {e}"); }
        }
    }
    for arg in std::env::args().skip(1) {
        // crypted.rar is opened without its password, so it must be refused.
        let locked = arg.ends_with("crypted.rar");
        match one(Path::new(&arg), None) {
            Ok(()) if !locked => {}
            Err(e) if locked => println!("{arg}: {e} (expected)"),
            Ok(()) => return Err(format!("{arg}: opened without a password").into()),
            Err(e) => return Err(format!("{arg}: {e}").into()),
        }
    }
    Ok(())
}
