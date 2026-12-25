// THROWAWAY spike S6: in-memory name index. Reads names only; prints only counts and times.
use std::sync::mpsc::channel;
use std::time::Instant;

fn main() {
    let root = std::env::args().nth(1).expect("root");
    let t = Instant::now();
    let (tx, rx) = channel::<(String, String)>();
    let seen = std::sync::atomic::AtomicUsize::new(0);
    let seen = &seen;
    ignore::WalkBuilder::new(&root).standard_filters(false).build_parallel().run(|| {
        let tx = tx.clone();
        Box::new(move |e| {
            if let Ok(e) = e {
                let parent = e.path().parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
                let _ = tx.send((parent, e.file_name().to_string_lossy().into_owned()));
            }
            if seen.fetch_add(1, std::sync::atomic::Ordering::Relaxed) >= 500_000 || t.elapsed().as_secs() >= 240 { ignore::WalkState::Quit } else { ignore::WalkState::Continue }
        })
    });
    drop(tx);
    let mut dirs = std::collections::HashMap::new();
    // One lowercase buffer, names separated by \0; entry start and parent id per name.
    let (mut hay, mut starts, mut parents) = (Vec::<u8>::new(), Vec::<u32>::new(), Vec::<u32>::new());
    for (parent, name) in rx {
        let next = dirs.len() as u32;
        parents.push(*dirs.entry(parent).or_insert(next));
        starts.push(hay.len() as u32);
        hay.extend_from_slice(name.to_lowercase().as_bytes());
        hay.push(0);
    }
    println!("walk+build {:?}: {} names, {} folders, names {} MB", t.elapsed(), starts.len(), dirs.len(), hay.len() >> 20);
    // Grow to at least 500k names to test the query against NFR-2.
    let (base, n) = (hay.clone(), starts.len());
    while starts.len() < 500_000 {
        let off = hay.len() as u32;
        for i in 0..n { starts.push(starts[i] + off); parents.push(parents[i]); }
        hay.extend_from_slice(&base);
    }
    for q in ["a", "main", "cargo.toml", "zzzznotthere", ".md"] {
        let t = Instant::now();
        let finder = memchr::memmem::Finder::new(q);
        let (mut hits, mut last) = (0usize, usize::MAX);
        for pos in finder.find_iter(&hay) {
            let i = starts.partition_point(|&s| s as usize <= pos) - 1;
            if i != last { hits += 1; last = i; }
        }
        println!("query {q:?} over {}: {hits} hits in {:?}", starts.len(), t.elapsed());
    }
}
