//! Files given to the program of a terminal, or opened to be looked at.
//!
//! What a program gets is a path. So what has none, a picture pasted from the clipboard, is written in a
//! folder of this app that is emptied when it opens and when it closes. The window names a file by the id
//! it got when the user dropped it, chose it, pasted it or pointed at it.

use std::collections::HashMap;
use std::io::{Cursor, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

use serde::Serialize;

/// A picture larger than this is not decoded: its pixels, not its file, are what fills the memory.
const MAX_PIXELS: u64 = 60_000_000;
const MAX_PASTED: usize = 64 * 1024 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum FileKind {
    Image,
    Svg,
    Pdf,
    Markdown,
    Docx,
    Csv,
    Json,
    Text,
    Other,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Attachment {
    pub id: String,
    pub name: String,
    pub path: Option<String>,
    pub kind: FileKind,
    pub mime: Option<&'static str>,
    pub bytes: u64,
    pub width: Option<u32>,
    pub height: Option<u32>,
    /// `file`, `pasted`, `terminal`, `diff`, `pages`.
    pub origin: String,
    /// It looks like it holds credentials.
    pub sensitive: bool,
    /// Why it cannot be shown, when it cannot.
    pub problem: Option<String>,
}

#[derive(Default)]
pub struct Attachments(Mutex<HashMap<String, (Attachment, PathBuf)>>);

/// No zeros, and almost all of it readable: a log with a few stray bytes is still a log.
fn looks_like_text(head: &[u8]) -> bool {
    let strange = String::from_utf8_lossy(head).chars().filter(|c| *c == '\u{fffd}').count();
    !head.contains(&0) && strange * 20 <= head.len().max(20)
}

/// Pictures that are not decoded here: the window draws those that its system knows.
fn only_drawn(head: &[u8]) -> Option<&'static str> {
    if head.starts_with(b"\x00\x00\x00\x0cJXL ") || head.starts_with(b"\xff\x0a") {
        return Some("image/jxl");
    }
    match (head.get(4..8)?, head.get(8..12)?) {
        (b"ftyp", b"avif" | b"avis") => Some("image/avif"),
        (b"ftyp", b"heic" | b"heix" | b"heim" | b"heis" | b"hevc" | b"mif1" | b"msf1") => Some("image/heic"),
        _ => None,
    }
}

/// By what it contains; the name only tells text from text.
fn classify(path: &Path, head: &[u8]) -> (FileKind, Option<&'static str>) {
    let extension = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    match image::guess_format(head) {
        Ok(image::ImageFormat::Png) => return (FileKind::Image, Some("image/png")),
        Ok(image::ImageFormat::Jpeg) => return (FileKind::Image, Some("image/jpeg")),
        Ok(image::ImageFormat::WebP) => return (FileKind::Image, Some("image/webp")),
        Ok(image::ImageFormat::Gif) => return (FileKind::Image, Some("image/gif")),
        Ok(image::ImageFormat::Bmp) if !looks_like_text(head) => return (FileKind::Image, Some("image/bmp")),
        Ok(image::ImageFormat::Ico) => return (FileKind::Image, Some("image/x-icon")),
        Ok(image::ImageFormat::Tiff) => return (FileKind::Image, Some("image/tiff")),
        _ => {}
    }
    if let Some(mime) = only_drawn(head) {
        return (FileKind::Image, Some(mime));
    }
    if head.windows(5).take(1024).any(|w| w == b"%PDF-") {
        return (FileKind::Pdf, Some("application/pdf"));
    }
    if head.starts_with(b"PK\x03\x04") && extension == "docx" {
        return (FileKind::Docx, None);
    }
    if !looks_like_text(head) {
        return (FileKind::Other, None);
    }
    let start = String::from_utf8_lossy(head);
    let start = start.trim_start_matches('\u{feff}').trim_start();
    if extension == "svg" || start.starts_with("<svg") || start.starts_with("<?xml") && start.contains("<svg") {
        return (FileKind::Svg, Some("image/svg+xml"));
    }
    (
        match extension.as_str() {
            "md" | "markdown" | "mdx" => FileKind::Markdown,
            "csv" | "tsv" => FileKind::Csv,
            "json" => FileKind::Json,
            _ => FileKind::Text,
        },
        None,
    )
}

/// Without what Windows puts in front of a real path, which most programs do not understand.
pub(crate) fn readable(path: &Path) -> String {
    let text = path.to_string_lossy().into_owned();
    match text.strip_prefix(r"\\?\") {
        Some(rest) if !rest.starts_with("UNC") => rest.to_string(),
        _ => text,
    }
}

/// A name that no shell and no agent can misread, and that says what it is: `captura-1f3a9c.png`.
fn plain_name(name: &str) -> String {
    let (stem, extension) = name.rsplit_once('.').unwrap_or((name, ""));
    let plain = |text: &str| -> String { text.chars().filter(char::is_ascii_alphanumeric).collect() };
    let first = stem.split_whitespace().next().map(plain).unwrap_or_default().to_lowercase();
    let first = if first.is_empty() { "archivo".into() } else { first.chars().take(24).collect::<String>() };
    let id = uuid::Uuid::new_v4().simple().to_string();
    let extension = plain(extension).to_lowercase();
    format!("{first}-{}{}{extension}", &id[..6], if extension.is_empty() { "" } else { "." })
}

impl Attachments {
    fn lock(&self) -> MutexGuard<'_, HashMap<String, (Attachment, PathBuf)>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn keep(&self, attachment: Attachment, path: PathBuf) -> Attachment {
        self.lock().insert(attachment.id.clone(), (attachment.clone(), path));
        attachment
    }

    fn content(&self, id: &str) -> Result<(Attachment, PathBuf), String> {
        self.lock().get(id).cloned().ok_or_else(|| "that file is no longer attached".into())
    }

    pub fn add_file(&self, path: &Path, origin: &str) -> Result<Attachment, String> {
        let real = path.canonicalize().map_err(|e| format!("{}: {e}", path.display()))?;
        let meta = real.metadata().map_err(|e| e.to_string())?;
        if !meta.is_file() {
            return Err(format!("{} is not a file", path.display()));
        }
        let mut head = vec![0u8; 16 * 1024];
        let count = std::fs::File::open(&real)
            .and_then(|mut f| f.read(&mut head))
            .map_err(|e| format!("{}: {e}", path.display()))?;
        head.truncate(count);
        let (kind, mime) = classify(&real, &head);
        let mut attachment = Attachment {
            id: uuid::Uuid::new_v4().to_string(),
            name: path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default(),
            path: Some(readable(&real)),
            kind,
            mime,
            bytes: meta.len(),
            width: None,
            height: None,
            origin: origin.into(),
            sensitive: crate::secret_scan::is_secret_file(&real) || crate::secret_scan::is_secret_file(path),
            problem: None,
        };
        if kind == FileKind::Image && only_drawn(&head).is_none() {
            match image::ImageReader::open(&real).and_then(|r| r.with_guessed_format()).map(|r| r.into_dimensions()) {
                Ok(Ok((width, height))) => {
                    (attachment.width, attachment.height) = (Some(width), Some(height));
                    if u64::from(width) * u64::from(height) > MAX_PIXELS {
                        attachment.problem = Some("too-many-pixels".into());
                    }
                }
                _ => attachment.problem = Some("unreadable".into()),
            }
        }
        Ok(self.keep(attachment, real))
    }

    /// What was dropped here. The system keeps the picture of a fresh screenshot for a moment and then moves
    /// it: a program that reads it later would find nothing, so it gets a copy.
    pub fn add_dropped(&self, path: &Path) -> Result<Attachment, String> {
        let passing = path.canonicalize().ok().zip(std::env::temp_dir().canonicalize().ok());
        if passing.is_some_and(|(file, folder)| file.starts_with(folder)) {
            let size = path.metadata().map_err(|e| e.to_string())?;
            if size.is_file() && size.len() <= MAX_PASTED as u64 {
                let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                return self.add_bytes(&name, &std::fs::read(path).map_err(|e| e.to_string())?, "file");
            }
        }
        self.add_file(path, "file")
    }

    /// Bytes that came from the clipboard or from the window: a pasted picture, the pages of a PDF.
    pub fn add_bytes(&self, name: &str, bytes: &[u8], origin: &str) -> Result<Attachment, String> {
        if bytes.len() > MAX_PASTED {
            return Err("that is too large to paste".into());
        }
        let folder = crate::paths::temporary();
        std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
        let path = folder.join(plain_name(name));
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        let mut attachment = self.add_file(&path, origin)?;
        attachment.name = name.into();
        if let Some((kept, _)) = self.lock().get_mut(&attachment.id) {
            kept.name = name.into();
        }
        Ok(attachment)
    }

    /// Forgotten here. A copy of this app stays until it closes: whoever got its path may still read it.
    pub fn remove(&self, id: &str) {
        self.lock().remove(id);
    }

    /// A stretch of the file, for the viewers.
    pub fn read(&self, id: &str, from: u64, count: u64) -> Result<Vec<u8>, String> {
        let (_, path) = self.content(id)?;
        let count = count.min(128 * 1024 * 1024);
        let mut file = std::fs::File::open(path).map_err(|e| e.to_string())?;
        file.seek(SeekFrom::Start(from)).map_err(|e| e.to_string())?;
        let mut out = vec![];
        file.take(count).read_to_end(&mut out).map_err(|e| e.to_string())?;
        Ok(out)
    }

    fn decode(&self, id: &str) -> Result<(image::DynamicImage, Attachment), String> {
        let (attachment, path) = self.content(id)?;
        if let Some(problem) = &attachment.problem {
            return Err(problem.clone());
        }
        let mut reader =
            image::ImageReader::open(path).and_then(|r| r.with_guessed_format()).map_err(|e| e.to_string())?;
        let mut limits = image::Limits::default();
        limits.max_alloc = Some(MAX_PIXELS * 4 + 1024 * 1024);
        reader.limits(limits);
        Ok((reader.decode().map_err(|e| e.to_string())?, attachment))
    }

    pub fn thumbnail(&self, id: &str, side: u32) -> Result<Vec<u8>, String> {
        let (picture, _) = self.decode(id)?;
        let mut out = Cursor::new(vec![]);
        picture
            .thumbnail(side.min(1600), side.min(1600))
            .write_to(&mut out, image::ImageFormat::Png)
            .map_err(|e| e.to_string())?;
        Ok(out.into_inner())
    }

    pub fn docx(&self, id: &str) -> Result<Vec<DocBlock>, String> {
        docx(&self.content(id)?.1)
    }
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase", tag = "type")]
pub enum DocBlock {
    Heading { level: u8, text: String },
    Paragraph { text: String, list: bool },
    Table { rows: Vec<Vec<String>> },
}

/// The words and tables of a Word document. Styles, pictures, notes and changes under review are not read.
fn docx(path: &Path) -> Result<Vec<DocBlock>, String> {
    use quick_xml::events::Event;
    const MAX_XML: u64 = 64 * 1024 * 1024;
    let file = std::fs::File::open(path).map_err(|e| e.to_string())?;
    let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;
    let entry = archive.by_name("word/document.xml").map_err(|_| "it has no document inside".to_string())?;
    // What it says it holds and what it holds are not always the same.
    let mut xml = vec![];
    entry.take(MAX_XML + 1).read_to_end(&mut xml).map_err(|e| e.to_string())?;
    if xml.len() as u64 > MAX_XML {
        return Err("the document is too large once unpacked".into());
    }
    let mut reader = quick_xml::Reader::from_reader(xml.as_slice());
    let mut blocks = vec![];
    // Open tables, the outermost first: a table inside another becomes text of its cell.
    let mut tables: Vec<Vec<Vec<String>>> = vec![];
    let (mut text, mut level, mut list, mut in_text, mut deleted) = (String::new(), 0u8, false, false, 0usize);
    loop {
        let event = reader.read_event().map_err(|e| e.to_string())?;
        let empty = matches!(event, Event::Empty(_));
        match event {
            Event::Eof => break,
            Event::Start(tag) | Event::Empty(tag) => match tag.name().as_ref() {
                b"w:del" if !empty => deleted += 1,
                b"w:t" => in_text = !empty,
                b"w:tab" => text.push('\t'),
                b"w:br" | b"w:cr" => text.push('\n'),
                b"w:numPr" => list = true,
                b"w:pStyle" => {
                    let value = tag.attributes().flatten().find(|a| a.key.as_ref() == b"w:val");
                    let style = value.map(|a| String::from_utf8_lossy(&a.value).to_lowercase()).unwrap_or_default();
                    if style.starts_with("heading")
                        || style.starts_with("ttulo")
                        || style.starts_with("título")
                        || style == "title"
                    {
                        level = style.chars().find_map(|c| c.to_digit(10)).unwrap_or(1).clamp(1, 6) as u8;
                    }
                }
                b"w:tbl" if !empty => tables.push(vec![]),
                b"w:tr" => tables.last_mut().into_iter().for_each(|t| t.push(vec![])),
                b"w:tc" => tables.last_mut().and_then(|t| t.last_mut()).into_iter().for_each(|r| r.push(String::new())),
                _ => {}
            },
            Event::Text(piece) if in_text && deleted == 0 => text.push_str(&piece.decode().map_err(|e| e.to_string())?),
            Event::GeneralRef(name) if in_text && deleted == 0 => match &name[..] {
                b"amp" => text.push('&'),
                b"lt" => text.push('<'),
                b"gt" => text.push('>'),
                b"quot" => text.push('"'),
                b"apos" => text.push('\''),
                _ => text.extend(name.resolve_char_ref().ok().flatten()),
            },
            Event::End(tag) => match tag.name().as_ref() {
                b"w:t" => in_text = false,
                b"w:del" => deleted = deleted.saturating_sub(1),
                b"w:p" => {
                    let said = std::mem::take(&mut text);
                    let (level, list) = (std::mem::take(&mut level), std::mem::take(&mut list));
                    if let Some(cell) = tables.last_mut().and_then(|t| t.last_mut()).and_then(|r| r.last_mut()) {
                        if !cell.is_empty() && !said.is_empty() {
                            cell.push('\n');
                        }
                        cell.push_str(&said);
                    } else if !said.trim().is_empty() {
                        blocks.push(if level > 0 {
                            DocBlock::Heading { level, text: said }
                        } else {
                            DocBlock::Paragraph { text: said, list }
                        });
                    }
                }
                b"w:tbl" => {
                    if let Some(rows) = tables.pop() {
                        match tables.last_mut().and_then(|t| t.last_mut()).and_then(|r| r.last_mut()) {
                            Some(cell) => {
                                cell.push_str(&rows.iter().map(|r| r.join(" | ")).collect::<Vec<_>>().join("\n"))
                            }
                            None => blocks.push(DocBlock::Table { rows }),
                        }
                    }
                }
                _ => {}
            },
            _ => {}
        }
    }
    Ok(blocks)
}

/// What a previous run left behind.
pub fn clean() {
    let _ = std::fs::remove_dir_all(crate::paths::temporary());
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    fn folder() -> PathBuf {
        let folder = std::env::temp_dir().join(format!("cf-attach-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&folder).unwrap();
        folder
    }
    fn file(folder: &Path, name: &str, content: &[u8]) -> PathBuf {
        let path = folder.join(name);
        std::fs::write(&path, content).unwrap();
        path
    }

    #[test]
    fn a_file_is_what_it_contains() {
        let (all, folder) = (Attachments::default(), folder());
        let mut png = Cursor::new(vec![]);
        image::RgbImage::new(3000, 20).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let picture = all.add_file(&file(&folder, "captura ñ.txt", png.get_ref()), "file").unwrap();
        assert_eq!((picture.kind, picture.width), (FileKind::Image, Some(3000)));
        assert!(all.thumbnail(&picture.id, 96).is_ok());
        all.remove(&picture.id);
        for (name, content, kind) in [
            ("a.png", &b"not a picture"[..], FileKind::Text),
            ("a.heic", b"\0\0\0\x18ftypheic\0\0\0\0", FileKind::Image),
            ("a.avif", b"\0\0\0\x18ftypavif\0\0\0\0", FileKind::Image),
            ("a.mp4", b"\0\0\0\x18ftypisom\0\0\0\0", FileKind::Other),
            ("b.txt", b"BM es una marca de autos", FileKind::Text),
            ("a.pdf", b"%PDF-1.7\n", FileKind::Pdf),
            ("a.svg", b"<svg xmlns='x'/>", FileKind::Svg),
            ("a.bin", b"\0\x01\x02", FileKind::Other),
            ("a.csv", b"a,b\n", FileKind::Csv),
            ("README.md", "# ñ".as_bytes(), FileKind::Markdown),
        ] {
            assert_eq!(all.add_file(&file(&folder, name, content), "file").unwrap().kind, kind, "{name}");
        }
        assert!(all.add_file(&file(&folder, ".env", b"A=1"), "file").unwrap().sensitive);
        assert!(all.add_file(&folder, "file").is_err());
    }

    #[test]
    fn a_picture_that_would_fill_the_memory_is_not_decoded() {
        let (all, folder) = (Attachments::default(), folder());
        let mut png = Cursor::new(vec![]);
        image::GrayImage::new(1, 1).write_to(&mut png, image::ImageFormat::Png).unwrap();
        let mut bytes = png.into_inner();
        // Its header now says 50000 × 50000. The checksum is redone so only the size is wrong.
        bytes[16..20].copy_from_slice(&50_000u32.to_be_bytes());
        bytes[20..24].copy_from_slice(&50_000u32.to_be_bytes());
        let mut crc = 0xffff_ffffu32;
        for byte in &bytes[12..29] {
            crc ^= u32::from(*byte);
            for _ in 0..8 {
                crc = if crc & 1 == 1 { (crc >> 1) ^ 0xedb8_8320 } else { crc >> 1 };
            }
        }
        bytes[29..33].copy_from_slice(&(!crc).to_be_bytes());
        let bomb = all.add_file(&file(&folder, "bomb.png", &bytes), "file").unwrap();
        assert_eq!(bomb.problem.as_deref(), Some("too-many-pixels"));
        assert!(all.thumbnail(&bomb.id, 64).is_err());
    }

    #[test]
    fn a_word_document_gives_its_words_and_tables() {
        let folder = folder();
        let path = folder.join("a.docx");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&path).unwrap());
        zip.start_file("word/document.xml", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(r#"<w:document xmlns:w="w"><w:body>
<w:p><w:pPr><w:pStyle w:val="Heading2"/></w:pPr><w:r><w:t>Año &amp; más</w:t></w:r></w:p>
<w:p><w:r><w:t xml:space="preserve">uno </w:t></w:r><w:del><w:r><w:t>borrado</w:t></w:r></w:del><w:r><w:t>dos</w:t></w:r></w:p>
<w:tbl><w:tr><w:tc><w:p><w:r><w:t>a</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>b</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
</w:body></w:document>"#.as_bytes()).unwrap();
        zip.finish().unwrap();
        let blocks = docx(&path).unwrap();
        assert_eq!(blocks[0], DocBlock::Heading { level: 2, text: "Año & más".into() });
        assert_eq!(blocks[1], DocBlock::Paragraph { text: "uno dos".into(), list: false });
        assert_eq!(blocks[2], DocBlock::Table { rows: vec![vec!["a".into(), "b".into()]] });
    }

    #[test]
    fn a_name_says_what_it_is_and_needs_no_quotes() {
        for (name, start, end) in [
            ("Captura de pantalla 2026-12-25 a la(s) 23.33.24.png", "captura-", ".png"),
            ("ñ $(rm).PNG", "", ".png"),
            ("Selección", "seleccin-", ""),
        ] {
            let made = plain_name(name);
            assert!(made.starts_with(start) && made.ends_with(end), "{made}");
            assert!(made.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.'), "{made}");
        }
    }
}
