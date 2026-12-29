// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! FR-25: pictures the webview can't show. Every file is generated here (or is the tiny synthetic
//! `tiny.heic`), never someone's photo. Taken from Bloom's `bloom-core/tests/decode.rs`.

#![allow(clippy::unwrap_used)]

use std::io::Cursor;
use std::path::{Path, PathBuf};

use burrow_core::picture::{self, Format};
use image::{DynamicImage, ImageFormat, Rgb, RgbImage};

/// The picture made of `path`, its longer side at most `edge`.
fn picture(path: &Path, edge: u32) -> RgbImage {
    let made = picture::scaled(path, edge).unwrap_or_else(|error| panic!("{path:?}: {error}"));
    image::load_from_memory(&made.data).unwrap().to_rgb8()
}

fn near(pixel: &Rgb<u8>, want: [u8; 3]) -> bool {
    pixel
        .0
        .iter()
        .zip(want)
        .all(|(have, want)| have.abs_diff(want) < 40)
}

const RED: [u8; 3] = [220, 30, 30];
const BLUE: [u8; 3] = [30, 40, 220];

/// Left half red, right half blue.
fn halves(width: u32, height: u32) -> RgbImage {
    RgbImage::from_fn(width, height, |x, _| {
        Rgb(if x < width / 2 { RED } else { BLUE })
    })
}

fn write(dir: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let path = dir.join(name);
    std::fs::write(&path, bytes).unwrap();
    path
}

fn encoded(image: &DynamicImage, format: ImageFormat) -> Vec<u8> {
    let mut bytes = Cursor::new(Vec::new());
    image.write_to(&mut bytes, format).unwrap();
    bytes.into_inner()
}

// ---- which files need a decoder -------------------------------------------------------------

#[test]
fn fr25_each_format_is_named_by_its_extension() {
    for (name, want) in [
        ("a.heic", Some(Format::Heic)),
        ("a.HEIF", Some(Format::Heic)),
        ("a.cr2", Some(Format::Raw)),
        ("a.cr3", Some(Format::Raw)),
        ("a.nef", Some(Format::Raw)),
        ("a.arw", Some(Format::Raw)),
        ("a.dng", Some(Format::Raw)),
        ("a.raf", Some(Format::Raw)),
        ("a.orf", Some(Format::Raw)),
        ("a.tif", Some(Format::Tiff)),
        ("a.TIFF", Some(Format::Tiff)),
        ("a.psd", Some(Format::Psd)),
        ("a.jxl", Some(Format::Jxl)),
        ("a.exr", Some(Format::Exr)),
        ("a.hdr", Some(Format::Hdr)),
        ("a.png", None),
        ("a.mp4", None),
    ] {
        assert_eq!(picture::format(Path::new(name)), want, "{name}");
    }
}

// ---- TIFF -----------------------------------------------------------------------

fn tiff_pages(path: &Path, pages: &[(u32, u32, [u8; 3])]) {
    use tiff::encoder::{TiffEncoder, colortype};
    let mut encoder = TiffEncoder::new(std::fs::File::create(path).unwrap()).unwrap();
    for &(width, height, color) in pages {
        let data: Vec<u8> = (0..width * height).flat_map(|_| color).collect();
        encoder
            .write_image::<colortype::RGB8>(width, height, &data)
            .unwrap();
    }
}

#[test]
fn fr25_a_tiff_thumbnail_is_the_first_page() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("scan.tif");
    tiff_pages(&path, &[(100, 50, RED), (50, 100, BLUE)]);
    let image = picture(&path, 64);
    assert_eq!(image.dimensions(), (64, 32));
    assert!(near(image.get_pixel(32, 16), RED));
}

// ---- PSD ------------------------------------------------------------------------------------

/// A Photoshop file with only its flattened composite: RGB, 8 bits, uncompressed.
fn psd_bytes(width: u32, height: u32, color_at: impl Fn(u32, u32) -> [u8; 3]) -> Vec<u8> {
    let mut bytes = b"8BPS".to_vec();
    bytes.extend(1_u16.to_be_bytes()); // version
    bytes.extend([0; 6]);
    bytes.extend(3_u16.to_be_bytes()); // channels
    bytes.extend(height.to_be_bytes());
    bytes.extend(width.to_be_bytes());
    bytes.extend(8_u16.to_be_bytes()); // depth
    bytes.extend(3_u16.to_be_bytes()); // RGB
    bytes.extend(0_u32.to_be_bytes()); // colour mode data
    bytes.extend(0_u32.to_be_bytes()); // image resources
    bytes.extend(0_u32.to_be_bytes()); // layer and mask information
    bytes.extend(0_u16.to_be_bytes()); // raw image data
    for channel in 0..3 {
        for y in 0..height {
            for x in 0..width {
                bytes.push(color_at(x, y)[channel]);
            }
        }
    }
    bytes
}

#[test]
fn fr25_a_psd_shows_its_flattened_composite() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(
        dir.path(),
        "art.psd",
        &psd_bytes(120, 80, |x, _| if x < 60 { RED } else { BLUE }),
    );
    let made = picture::scaled(&path, 32).unwrap();
    assert_eq!((made.width, made.height), (120, 80));
    let image = picture(&path, 60);
    assert_eq!(image.dimensions(), (60, 40));
    assert!(near(image.get_pixel(10, 20), RED));
    assert!(near(image.get_pixel(50, 20), BLUE));
}

#[test]
fn fr25_a_file_that_is_not_a_psd_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), "bad.psd", b"not photoshop at all, not at all");
    assert!(picture::scaled(&path, 64).is_err());
}

// ---- JPEG XL --------------------------------------------------------------------------------

fn jxl_bytes(image: &RgbImage) -> Vec<u8> {
    use zune_heic::zune_core::bit_depth::BitDepth;
    use zune_heic::zune_core::colorspace::ColorSpace;
    use zune_heic::zune_core::options::EncoderOptions;
    let options = EncoderOptions::new(
        image.width() as usize,
        image.height() as usize,
        ColorSpace::RGB,
        BitDepth::Eight,
    );
    let mut out = Vec::new();
    zune_jpegxl::JxlSimpleEncoder::new(image.as_raw(), options)
        .encode(&mut out)
        .unwrap();
    out
}

#[test]
fn fr25_a_jpeg_xl_file_is_decoded() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), "a.jxl", &jxl_bytes(&halves(96, 64)));
    let made = picture::scaled(&path, 32).unwrap();
    assert_eq!((made.width, made.height), (96, 64));
    let image = picture(&path, 48);
    assert_eq!(image.dimensions(), (48, 32));
    assert!(
        near(image.get_pixel(8, 16), RED),
        "{:?}",
        image.get_pixel(8, 16)
    );
    assert!(
        near(image.get_pixel(40, 16), BLUE),
        "{:?}",
        image.get_pixel(40, 16)
    );
}

// ---- HEIC -----------------------------------------------------------------------------------

#[test]
fn fr25_a_heic_file_is_decoded() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/images/tiny.heic");
    let made = picture::scaled(&path, 32).unwrap();
    assert_eq!((made.width, made.height), (96, 64));
    let image = picture(&path, 48);
    assert_eq!(image.dimensions(), (48, 32));
    // Left red, right blue, as HEVC's lossy colours allow.
    assert!(image.get_pixel(8, 16)[0] > 150 && image.get_pixel(8, 16)[2] < 100);
    assert!(image.get_pixel(40, 16)[2] > 150 && image.get_pixel(40, 16)[0] < 100);
}

#[test]
fn fr25_a_damaged_heic_is_an_error() {
    let dir = tempfile::tempdir().unwrap();
    let bytes = std::fs::read(Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/images/tiny.heic"))
        .unwrap();
    let cut = write(dir.path(), "cut.heic", &bytes[..bytes.len() / 2]);
    assert!(picture::scaled(&cut, 64).is_err());
    let junk = write(dir.path(), "junk.heic", &[7; 300]);
    assert!(picture::scaled(&junk, 64).is_err());
}

// ---- RAW (the embedded preview) -------------------------------------------------------------

fn jpeg(width: u32, height: u32) -> Vec<u8> {
    encoded(
        &DynamicImage::ImageRgb8(halves(width, height)),
        ImageFormat::Jpeg,
    )
}

/// A TIFF-based RAW (like NEF or ARW): a first directory holding only the orientation, a tiny
/// thumbnail JPEG, some sensor-looking bytes, then the camera's full-size preview JPEG.
fn tiff_raw(orientation: u16) -> Vec<u8> {
    let mut bytes = b"II*\0".to_vec();
    bytes.extend(8_u32.to_le_bytes());
    bytes.extend(1_u16.to_le_bytes());
    for field in [0x0112_u16, 3] {
        bytes.extend(field.to_le_bytes());
    }
    bytes.extend(1_u32.to_le_bytes());
    bytes.extend(orientation.to_le_bytes());
    bytes.extend([0, 0]);
    bytes.extend(0_u32.to_le_bytes());
    bytes.extend(jpeg(32, 24));
    bytes.extend((0..5000_u32).map(|i| (i * 7 % 251) as u8));
    bytes.extend(jpeg(240, 160));
    bytes.extend([0; 100]);
    bytes
}

#[test]
fn fr25_a_tiff_based_raw_shows_its_largest_embedded_preview() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["a.nef", "a.arw", "a.cr2", "a.dng", "a.orf"] {
        let path = write(dir.path(), name, &tiff_raw(1));
        let preview = picture::raw_preview(&path).unwrap();
        assert_eq!((preview.width, preview.height), (240, 160), "{name}");
        let image = picture(&path, 120);
        assert_eq!(image.dimensions(), (120, 80), "{name}");
        assert!(near(image.get_pixel(20, 40), RED), "{name}");
        assert!(near(image.get_pixel(100, 40), BLUE), "{name}");
    }
}

#[test]
fn fr25_a_raw_files_own_orientation_turns_the_preview() {
    let dir = tempfile::tempdir().unwrap();
    // 6: the camera was turned, so the picture is rotated a quarter turn clockwise.
    let path = write(dir.path(), "a.nef", &tiff_raw(6));
    let image = picture(&path, 120);
    assert_eq!(image.dimensions(), (80, 120));
    // The left (red) half is now on top.
    assert!(near(image.get_pixel(40, 20), RED));
    assert!(near(image.get_pixel(40, 100), BLUE));
}

#[test]
fn fr25_a_raw_in_a_box_container_has_its_preview_found_too() {
    // CR3 is ISO base media: a JPEG sits inside one of its boxes.
    let mut bytes = b"\0\0\0\x18ftypcrx \0\0\0\x01crx isom".to_vec();
    bytes.extend([0; 40]);
    bytes.extend(jpeg(200, 150));
    bytes.extend([0; 40]);
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), "a.cr3", &bytes);
    let image = picture(&path, 100);
    assert_eq!(image.dimensions(), (100, 75));
}

#[test]
fn fr25_a_raw_without_a_jpeg_has_no_picture_and_says_why() {
    let dir = tempfile::tempdir().unwrap();
    let path = write(dir.path(), "a.nef", &tiff_raw(1)[..30]);
    let error = picture::scaled(&path, 64).unwrap_err();
    assert!(error.to_string().contains("no JPEG preview"), "{error}");
}

#[test]
fn fr25_a_preview_that_starts_across_a_read_boundary_is_found() {
    // The scan reads in blocks; a JPEG whose first bytes straddle one must still be seen.
    let dir = tempfile::tempdir().unwrap();
    for pad in [
        1024 * 1024 - 3,
        1024 * 1024 - 2,
        1024 * 1024 - 1,
        1024 * 1024,
    ] {
        let mut bytes = vec![0_u8; pad];
        bytes.extend(jpeg(80, 60));
        let path = write(dir.path(), "a.nef", &bytes);
        let preview = picture::raw_preview(&path).unwrap();
        assert_eq!(
            (preview.offset, preview.width),
            (pad as u64, 80),
            "pad {pad}"
        );
    }
}

// ---- EXR and HDR ----------------------------------------------------------------------------

/// A floating-point picture: a ramp from black to `peak` across, with a dim left edge.
fn ramp(width: u32, height: u32, peak: f32) -> image::Rgb32FImage {
    image::Rgb32FImage::from_fn(width, height, |x, _| {
        let v = peak * x as f32 / (width - 1) as f32;
        image::Rgb([v, v, v])
    })
}

#[test]
fn fr25_an_exr_is_tone_mapped_not_clipped() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.exr");
    DynamicImage::ImageRgb32F(ramp(64, 8, 16.0))
        .save(&path)
        .unwrap();
    let image = picture(&path, 64);
    let at = |x: u32| u32::from(image.get_pixel(x, 4)[0]);
    // Dark stays dark, brighter is brighter all the way, and 16 times white isn't all white.
    assert!(at(0) < 10);
    assert!(at(16) < at(32) && at(32) < at(48) && at(48) <= at(63));
    assert!(
        at(32) < 250,
        "the middle of the ramp ({}) isn't clipped",
        at(32)
    );
    assert!(at(63) > 200);
}

#[test]
fn fr25_an_exr_within_range_is_only_gamma_encoded() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.exr");
    DynamicImage::ImageRgb32F(image::Rgb32FImage::from_pixel(
        8,
        8,
        image::Rgb([0.5, 0.5, 0.5]),
    ))
    .save(&path)
    .unwrap();
    let image = picture(&path, 8);
    // Linear 0.5 is 188 in sRGB.
    assert!(
        image.get_pixel(4, 4)[0].abs_diff(188) <= 3,
        "{}",
        image.get_pixel(4, 4)[0]
    );
}

#[test]
fn fr25_a_radiance_hdr_is_decoded_and_tone_mapped() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("a.hdr");
    let ramp = ramp(64, 8, 8.0);
    let pixels: Vec<Rgb<f32>> = ramp.pixels().copied().collect();
    let file = std::fs::File::create(&path).unwrap();
    image::codecs::hdr::HdrEncoder::new(file)
        .encode(&pixels, 64, 8)
        .unwrap();
    let image = picture(&path, 64);
    assert!(image.get_pixel(0, 4)[0] < 10);
    assert!(image.get_pixel(63, 4)[0] > 200);
    assert!(image.get_pixel(32, 4)[0] < 250);
}

#[test]
fn fr25_transparency_is_kept() {
    let dir = tempfile::tempdir().unwrap();
    let clear = image::RgbaImage::from_pixel(8, 8, image::Rgba([200, 0, 0, 0]));
    let path = dir.path().join("a.tif");
    DynamicImage::ImageRgba8(clear).save(&path).unwrap();
    let made = picture::scaled(&path, 8).unwrap();
    assert!(made.png);
    let back = image::load_from_memory(&made.data).unwrap().to_rgba8();
    assert_eq!(back.get_pixel(4, 4)[3], 0);
}

#[test]
fn fr25_files_over_256_mb_are_not_decoded() {
    let dir = tempfile::tempdir().unwrap();
    for name in ["a.heic", "a.psd", "a.tif", "a.nef"] {
        let path = dir.path().join(name);
        let file = std::fs::File::create(&path).unwrap();
        file.set_len(picture::MAX_FILE_BYTES + 1).unwrap();
        let error = picture::scaled(&path, 64).err().unwrap();
        assert!(error.to_string().contains("too large"), "{name}: {error}");
    }
}
