// SPDX-License-Identifier: MPL-2.0
// Copyright (C) 2026 Burrow contributors

//! Pictures the webview can't show (FR-25): HEIC, RAW, TIFF, PSD, JPEG XL, and the
//! floating-point EXR and HDR. Taken from Bloom (`bloom-core/src/decode.rs` and `thumbs.rs`,
//! MPL-2.0), without pages, caches or its memory budget: the caller decides how many are decoded
//! at once. A RAW file shows the camera's embedded JPEG only, since a full decode of the sensor
//! data has only LGPL libraries. PSD shows the flattened image Photoshop saves.

use std::fs::File;
use std::io::{self, BufReader, Cursor, Read, Seek, SeekFrom};
use std::path::Path;

use image::metadata::Orientation;
use image::{
    DynamicImage, GrayAlphaImage, GrayImage, ImageDecoder, ImageFormat, ImageReader, Limits,
    RgbImage, RgbaImage,
};

/// Largest file read into memory to decode (a PSD or a HEIC): bigger ones are refused.
pub const MAX_FILE_BYTES: u64 = 256 * 1024 * 1024;

/// A format this module decodes or helps with.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Format {
    Heic,
    Raw,
    Tiff,
    Psd,
    Jxl,
    Exr,
    Hdr,
}

const HEIC: &[&str] = &["heic", "heif", "hif"];
const RAW: &[&str] = &[
    "cr2", "cr3", "crw", "nef", "nrw", "arw", "srf", "sr2", "raf", "orf", "rw2", "dng", "pef",
    "srw", "x3f", "3fr", "erf", "kdc", "mrw", "iiq",
];

/// The format a file name says, or `None` for one `image` reads by itself or isn't an image.
#[must_use]
pub fn format(path: &Path) -> Option<Format> {
    let extension = path.extension()?.to_str()?.to_ascii_lowercase();
    let is = |list: &[&str]| list.contains(&extension.as_str());
    Some(match extension.as_str() {
        _ if is(HEIC) => Format::Heic,
        _ if is(RAW) => Format::Raw,
        "tif" | "tiff" => Format::Tiff,
        "psd" | "psb" => Format::Psd,
        "jxl" => Format::Jxl,
        "exr" => Format::Exr,
        "hdr" => Format::Hdr,
        _ => return None,
    })
}

/// Why a file has no picture. All of them show the tile's placeholder.
#[derive(Debug, thiserror::Error)]
pub enum DecodeError {
    #[error("{0}")]
    Unsupported(String),
    #[error("{0}")]
    Corrupt(String),
    #[error("the file can't be read: {0}")]
    Io(#[from] io::Error),
    #[error("the file is too large to decode")]
    TooLarge,
}

fn corrupt(error: impl ToString) -> DecodeError {
    DecodeError::Corrupt(error.to_string())
}

fn read_all(path: &Path) -> Result<Vec<u8>, DecodeError> {
    let file = File::open(path)?;
    if file.metadata()?.len() > MAX_FILE_BYTES {
        return Err(DecodeError::TooLarge);
    }
    let mut bytes = Vec::new();
    BufReader::new(file).read_to_end(&mut bytes)?;
    Ok(bytes)
}

/// A decoded picture and the orientation its metadata asks for (not yet applied).
pub struct Decoded {
    pub image: DynamicImage,
    pub orientation: Orientation,
}

fn upright(image: DynamicImage) -> Decoded {
    Decoded {
        image,
        orientation: Orientation::NoTransforms,
    }
}

fn dimensions(width: Option<usize>, height: Option<usize>) -> Result<(u32, u32), DecodeError> {
    let to = |side: Option<usize>| {
        side.and_then(|side| u32::try_from(side).ok())
            .ok_or_else(|| corrupt("the image has no size"))
    };
    Ok((to(width)?, to(height)?))
}

fn heic(path: &Path) -> Result<Decoded, DecodeError> {
    use zune_heic::zune_core::bytestream::ZCursor;
    use zune_heic::zune_core::colorspace::ColorSpace;
    use zune_heic::zune_core::options::DecoderOptions;

    let bytes = read_all(path)?;
    // The software decoder everywhere, so a picture looks the same on every OS.
    let options = DecoderOptions::default()
        .hvec_set_use_videotoolbox(false)
        .set_max_width(16_384)
        .set_max_height(16_384);
    let mut decoder = zune_heic::HeifDecoder::new_with_options(ZCursor::new(&bytes), options);
    let pixels = decoder.decode().map_err(corrupt)?;
    let (width, height) = dimensions(decoder.width(), decoder.height())?;
    let space = decoder
        .colorspace()
        .ok_or_else(|| corrupt("no colour space"))?;
    let wrong = || corrupt("the pixel data is short");
    let image = match space {
        ColorSpace::RGB => RgbImage::from_raw(width, height, pixels).map(DynamicImage::ImageRgb8),
        ColorSpace::RGBA => {
            RgbaImage::from_raw(width, height, pixels).map(DynamicImage::ImageRgba8)
        }
        ColorSpace::Luma => {
            GrayImage::from_raw(width, height, pixels).map(DynamicImage::ImageLuma8)
        }
        ColorSpace::LumaA => {
            GrayAlphaImage::from_raw(width, height, pixels).map(DynamicImage::ImageLumaA8)
        }
        other => {
            return Err(DecodeError::Unsupported(format!(
                "HEIC colour space {other:?} isn't supported"
            )));
        }
    };
    Ok(upright(image.ok_or_else(wrong)?))
}

fn psd(path: &Path) -> Result<Decoded, DecodeError> {
    let bytes = read_all(path)?;
    let file = psd::Psd::from_bytes(&bytes).map_err(corrupt)?;
    let (width, height) = (file.width(), file.height());
    let image = RgbaImage::from_raw(width, height, file.rgba())
        .ok_or_else(|| corrupt("the composite is short"))?;
    Ok(upright(DynamicImage::ImageRgba8(image)))
}

fn jxl(path: &Path) -> Result<Decoded, DecodeError> {
    use jxl_oxide::{EnumColourEncoding, JxlImage, PixelFormat, RenderingIntent};

    let mut image = JxlImage::builder().open(path).map_err(corrupt)?;
    image.request_color_encoding(EnumColourEncoding::srgb(RenderingIntent::Relative));
    let format = image.pixel_format();
    let frame = image.render_frame(0).map_err(corrupt)?;
    let planes = frame.image_all_channels();
    let (width, height, channels) = (
        u32::try_from(planes.width()).map_err(corrupt)?,
        u32::try_from(planes.height()).map_err(corrupt)?,
        planes.channels(),
    );
    let byte = |value: f32| (value.clamp(0.0, 1.0) * 255.0 + 0.5) as u8;
    let samples = planes.buf();
    let wrong = || corrupt("the rendered pixels are short");
    let picture = match (format, channels) {
        (PixelFormat::Gray, 1) => {
            GrayImage::from_raw(width, height, samples.iter().map(|v| byte(*v)).collect())
                .map(DynamicImage::ImageLuma8)
        }
        (PixelFormat::Graya, 2) => {
            GrayAlphaImage::from_raw(width, height, samples.iter().map(|v| byte(*v)).collect())
                .map(DynamicImage::ImageLumaA8)
        }
        (PixelFormat::Rgb, 3) => {
            RgbImage::from_raw(width, height, samples.iter().map(|v| byte(*v)).collect())
                .map(DynamicImage::ImageRgb8)
        }
        (PixelFormat::Rgba, 4) => {
            RgbaImage::from_raw(width, height, samples.iter().map(|v| byte(*v)).collect())
                .map(DynamicImage::ImageRgba8)
        }
        _ => {
            return Err(DecodeError::Unsupported(
                "this JPEG XL colour layout isn't supported".into(),
            ));
        }
    };
    Ok(upright(picture.ok_or_else(wrong)?))
}

/// A camera RAW file's embedded JPEG: where it starts in the file and how big it is.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Preview {
    pub offset: u64,
    pub width: u32,
    pub height: u32,
}

/// Most embedded JPEGs looked at in one file.
const MAX_CANDIDATES: usize = 256;
/// What is read to learn a candidate's size: a JPEG's header comes first.
const HEADER_WINDOW: u64 = 1024 * 1024;

/// Finds the biggest JPEG inside a RAW file: cameras store a full-size preview, a smaller one and
/// a thumbnail, all as plain JPEGs. The sensor data is never read.
pub fn raw_preview(path: &Path) -> Result<Preview, DecodeError> {
    let mut file = File::open(path)?;
    let mut candidates = Vec::new();
    let mut buffer = vec![0_u8; 1024 * 1024];
    let (mut base, mut carried) = (0_u64, 0_usize);
    loop {
        let read = file.read(&mut buffer[carried..])?;
        if read == 0 {
            break;
        }
        let end = carried + read;
        let mut at = 0;
        while at + 4 <= end {
            // SOI and the marker that must follow it: APPn, DQT, DHT, COM.
            if buffer[at] == 0xFF
                && buffer[at + 1] == 0xD8
                && buffer[at + 2] == 0xFF
                && matches!(buffer[at + 3], 0xE0..=0xEF | 0xDB | 0xC4 | 0xFE)
            {
                candidates.push(base + at as u64);
                if candidates.len() >= MAX_CANDIDATES {
                    break;
                }
            }
            at += 1;
        }
        if candidates.len() >= MAX_CANDIDATES {
            break;
        }
        // The last bytes may begin a marker that the next read finishes.
        carried = 3.min(end);
        buffer.copy_within(end - carried..end, 0);
        base += (end - carried) as u64;
    }
    let mut best: Option<Preview> = None;
    for offset in candidates {
        file.seek(SeekFrom::Start(offset))?;
        let mut decoder =
            jpeg_decoder::Decoder::new(BufReader::new((&mut file).take(HEADER_WINDOW)));
        if decoder.read_info().is_err() {
            continue;
        }
        let Some(info) = decoder.info() else { continue };
        let found = Preview {
            offset,
            width: u32::from(info.width),
            height: u32::from(info.height),
        };
        let area = |p: Preview| u64::from(p.width) * u64::from(p.height);
        if best.is_none_or(|current| area(found) > area(current)) {
            best = Some(found);
        }
    }
    best.ok_or_else(|| DecodeError::Unsupported("the RAW file has no JPEG preview".into()))
}

/// The orientation a TIFF-based RAW file (CR2, NEF, ARW, DNG, ORF, RW2, PEF) records in its first
/// directory; `None` for a file that isn't TIFF-based (CR3, RAF) or says nothing.
#[must_use]
pub fn raw_orientation(path: &Path) -> Option<Orientation> {
    let mut file = File::open(path).ok()?;
    let mut head = [0_u8; 8];
    file.read_exact(&mut head).ok()?;
    let little = match &head[..4] {
        b"II*\0" => true,
        b"MM\0*" => false,
        // Olympus and Panasonic have their own magic after the byte order.
        [b'I', b'I', _, _] => true,
        [b'M', b'M', _, _] => false,
        _ => return None,
    };
    let word = |bytes: [u8; 2]| {
        if little {
            u16::from_le_bytes(bytes)
        } else {
            u16::from_be_bytes(bytes)
        }
    };
    let long = |bytes: [u8; 4]| {
        if little {
            u32::from_le_bytes(bytes)
        } else {
            u32::from_be_bytes(bytes)
        }
    };
    let first = long([head[4], head[5], head[6], head[7]]);
    file.seek(SeekFrom::Start(u64::from(first))).ok()?;
    let mut count = [0_u8; 2];
    file.read_exact(&mut count).ok()?;
    for _ in 0..word(count).min(512) {
        let mut entry = [0_u8; 12];
        file.read_exact(&mut entry).ok()?;
        if word([entry[0], entry[1]]) == 0x0112 {
            let value = u8::try_from(word([entry[8], entry[9]])).ok()?;
            return Orientation::from_exif(value);
        }
    }
    None
}

/// Brings a floating-point picture (EXR, HDR) into the range a screen shows: bright values are
/// rolled off instead of clipped, and the result is gamma-encoded. A picture that is not
/// floating-point is returned as it is.
#[must_use]
pub fn tone_map(image: DynamicImage) -> DynamicImage {
    let alpha = image.color().has_alpha();
    let (width, height) = (image.width(), image.height());
    let rgba = match image {
        DynamicImage::ImageRgb32F(_) | DynamicImage::ImageRgba32F(_) => image.to_rgba32f(),
        other => return other,
    };
    // The white point is the 99.5th percentile of the brightest channel: a few hot pixels (the
    // sun, a lamp) don't make the rest of the picture dark.
    let mut peaks: Vec<f32> = rgba
        .pixels()
        .map(|pixel| pixel.0[..3].iter().copied().fold(0.0_f32, f32::max))
        .filter(|value| value.is_finite())
        .collect();
    peaks.sort_by(f32::total_cmp);
    let white = peaks
        .get((peaks.len() * 995 / 1000).min(peaks.len().saturating_sub(1)))
        .copied()
        .unwrap_or(1.0)
        .max(1.0);
    let encode = |value: f32| {
        let linear = if value.is_finite() {
            value.max(0.0)
        } else {
            0.0
        };
        // Extended Reinhard: 0 stays 0, `white` maps to 1, and values below 1 move little.
        let mapped = linear * (1.0 + linear / (white * white)) / (1.0 + linear);
        let mapped = if white <= 1.0 {
            linear.min(1.0)
        } else {
            mapped.min(1.0)
        };
        let srgb = if mapped <= 0.003_130_8 {
            mapped * 12.92
        } else {
            1.055 * mapped.powf(1.0 / 2.4) - 0.055
        };
        (srgb.clamp(0.0, 1.0) * 255.0 + 0.5) as u8
    };
    if alpha {
        let mut out = RgbaImage::new(width, height);
        for (to, from) in out.pixels_mut().zip(rgba.pixels()) {
            let [r, g, b, a] = from.0;
            to.0 = [
                encode(r),
                encode(g),
                encode(b),
                (a.clamp(0.0, 1.0) * 255.0 + 0.5) as u8,
            ];
        }
        DynamicImage::ImageRgba8(out)
    } else {
        let mut out = RgbImage::new(width, height);
        for (to, from) in out.pixels_mut().zip(rgba.pixels()) {
            let [r, g, b, _] = from.0;
            to.0 = [encode(r), encode(g), encode(b)];
        }
        DynamicImage::ImageRgb8(out)
    }
}

/// A picture ready for an `<img>`, and the size of the one it was made from, the way it is shown.
#[derive(Debug)]
pub struct Picture {
    pub data: Vec<u8>,
    /// PNG when it has transparency, JPEG when it hasn't.
    pub png: bool,
    pub width: u32,
    pub height: u32,
}

/// Most memory one decode may take.
const MAX_DECODED_BYTES: u64 = 512 * 1024 * 1024;
/// Largest embedded JPEG, whatever the decode scale: progressive JPEGs buffer every coefficient.
const MAX_JPEG_PIXELS: u64 = 256_000_000;
const JPEG_QUALITY: u8 = 85;

/// The picture in `path`, its longer side at most `edge`.
pub fn scaled(path: &Path, edge: u32) -> Result<Picture, DecodeError> {
    if std::fs::metadata(path)?.len() > MAX_FILE_BYTES {
        return Err(DecodeError::TooLarge);
    }
    match format(path) {
        Some(Format::Raw) => raw(path, edge),
        Some(Format::Heic) => finish(heic(path)?, edge),
        Some(Format::Psd) => {
            fits(psd_size(path)?, 12)?;
            finish(psd(path)?, edge)
        }
        Some(Format::Jxl) => {
            let image = jxl_oxide::JxlImage::builder().open(path).map_err(corrupt)?;
            fits((image.width(), image.height()), 32)?;
            finish(jxl(path)?, edge)
        }
        // TIFF, EXR and HDR are `image`'s own; the content decides which.
        _ => {
            let mut reader = ImageReader::open(path)?.with_guessed_format()?;
            let mut limits = Limits::default();
            limits.max_alloc = Some(MAX_DECODED_BYTES);
            reader.limits(limits);
            let mut decoder = reader.into_decoder().map_err(corrupt)?;
            if decoder.total_bytes() > MAX_DECODED_BYTES {
                return Err(DecodeError::TooLarge);
            }
            let orientation = decoder.orientation().unwrap_or(Orientation::NoTransforms);
            let image = DynamicImage::from_decoder(decoder).map_err(corrupt)?;
            finish(Decoded { image, orientation }, edge)
        }
    }
}

fn fits((width, height): (u32, u32), bytes_per_pixel: u64) -> Result<(), DecodeError> {
    if u64::from(width) * u64::from(height) * bytes_per_pixel > MAX_DECODED_BYTES {
        return Err(DecodeError::TooLarge);
    }
    Ok(())
}

fn psd_size(path: &Path) -> Result<(u32, u32), DecodeError> {
    let mut header = [0_u8; 22];
    File::open(path)?.read_exact(&mut header)?;
    if &header[..4] != b"8BPS" {
        return Err(corrupt("not a Photoshop file"));
    }
    let height = u32::from_be_bytes([header[14], header[15], header[16], header[17]]);
    let width = u32::from_be_bytes([header[18], header[19], header[20], header[21]]);
    Ok((width, height))
}

/// A camera RAW file's embedded preview, decoded at a reduced scale.
fn raw(path: &Path, edge: u32) -> Result<Picture, DecodeError> {
    let preview = raw_preview(path)?;
    if u64::from(preview.width) * u64::from(preview.height) > MAX_JPEG_PIXELS {
        return Err(DecodeError::TooLarge);
    }
    let mut file = File::open(path)?;
    file.seek(SeekFrom::Start(preview.offset))?;
    let mut decoder = jpeg_decoder::Decoder::new(BufReader::new(file));
    decoder.read_info().map_err(corrupt)?;
    // The smallest scale whose longer side still covers the wanted size.
    let wanted = u16::try_from(edge).unwrap_or(u16::MAX);
    decoder.scale(wanted, wanted).map_err(corrupt)?;
    // The camera's own record of how it was held beats the preview's, which often has none.
    let orientation = raw_orientation(path)
        .or_else(|| decoder.exif_data().and_then(Orientation::from_exif_chunk))
        .unwrap_or(Orientation::NoTransforms);
    let bytes = decoder.decode().map_err(corrupt)?;
    let info = decoder.info().ok_or_else(|| corrupt("no JPEG header"))?;
    let (width, height) = (u32::from(info.width), u32::from(info.height));
    let image = match info.pixel_format {
        jpeg_decoder::PixelFormat::L8 => {
            GrayImage::from_raw(width, height, bytes).map(DynamicImage::ImageLuma8)
        }
        jpeg_decoder::PixelFormat::RGB24 => {
            RgbImage::from_raw(width, height, bytes).map(DynamicImage::ImageRgb8)
        }
        _ => None,
    }
    .ok_or_else(|| DecodeError::Unsupported("this preview's colours aren't supported".into()))?;
    let mut made = finish(Decoded { image, orientation }, edge)?;
    (made.width, made.height) = turned((preview.width, preview.height), orientation);
    Ok(made)
}

fn turned((width, height): (u32, u32), orientation: Orientation) -> (u32, u32) {
    use Orientation::{Rotate90, Rotate90FlipH, Rotate270, Rotate270FlipH};
    match orientation {
        Rotate90 | Rotate270 | Rotate90FlipH | Rotate270FlipH => (height, width),
        _ => (width, height),
    }
}

fn finish(decoded: Decoded, edge: u32) -> Result<Picture, DecodeError> {
    let Decoded { image, orientation } = decoded;
    let (width, height) = turned((image.width(), image.height()), orientation);
    let mut small = if image.width().max(image.height()) > edge {
        image.thumbnail(edge, edge)
    } else {
        image
    };
    // Floating-point pictures (EXR, HDR) come into range at the small size, which is cheap, and
    // turning is too.
    small = tone_map(small);
    small.apply_orientation(orientation);
    let png = small.color().has_alpha();
    let mut data = Vec::new();
    if png {
        DynamicImage::ImageRgba8(small.to_rgba8())
            .write_to(&mut Cursor::new(&mut data), ImageFormat::Png)
            .map_err(corrupt)?;
    } else {
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut data, JPEG_QUALITY)
            .encode_image(&small.to_rgb8())
            .map_err(corrupt)?;
    }
    Ok(Picture {
        data,
        png,
        width,
        height,
    })
}
