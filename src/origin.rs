//! Optional, explicit lookup on the publisher's page. Match by exact URL first.
//! A compressed search thumbnail can also be compared against a bounded set of photos.
use crate::media::{Media, embedded};
use image::{ImageReader, Limits, imageops::FilterType};
use reqwest::Client;
use std::{collections::HashMap, io::Cursor, time::Duration};

struct Sample {
    ratio: f32,
    rgb: Vec<u8>,
}
fn decode(data: Vec<u8>) -> Option<Sample> {
    let mut reader = ImageReader::new(Cursor::new(data))
        .with_guessed_format()
        .ok()?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(9000);
    limits.max_image_height = Some(9000);
    limits.max_alloc = Some(90_000_000);
    reader.limits(limits);
    let img = reader.decode().ok()?;
    if img.width() < 48 || img.height() < 48 {
        return None;
    }
    Some(Sample {
        ratio: img.width() as f32 / img.height() as f32,
        rgb: img
            .resize_exact(24, 24, FilterType::Triangle)
            .to_rgb8()
            .into_raw(),
    })
}
async fn sample(client: &Client, url: &str) -> Option<Sample> {
    let bytes = if let Some((_, bytes)) = embedded(url) {
        bytes
    } else {
        let mut response = client.get(url).send().await.ok()?.error_for_status().ok()?;
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await.ok()? {
            if bytes.len() + chunk.len() > 7_000_000 {
                return None;
            }
            bytes.extend_from_slice(&chunk);
        }
        bytes
    };
    tokio::task::spawn_blocking(move || decode(bytes))
        .await
        .ok()?
}

impl Sample {
    fn distance(&self, other: &Self) -> Option<f32> {
        if (self.ratio / other.ratio - 1.).abs() > 0.035 {
            return None;
        }
        let mut difference = 0u32;
        let mut distinct = 0;
        let mut changed = 0;
        for (n, (&a, &b)) in self.rgb.iter().zip(&other.rgb).enumerate() {
            let d = a.abs_diff(b);
            difference += d as u32;
            distinct += usize::from(a.abs_diff(self.rgb[n % 3]) > 16);
            changed += usize::from(d > 38);
        }
        let len = self.rgb.len();
        let score = difference as f32 / len as f32;
        // Reject solid placeholders, crops, and matches with large local differences.
        (distinct > len / 16 && changed < len / 24 && score < 9.).then_some(score)
    }
}

pub async fn find(known: Vec<String>, candidates: Vec<Media>) -> Vec<Media> {
    let mut families: HashMap<String, Vec<Media>> = HashMap::new();
    for file in candidates {
        if file.kind == "image" && !file.family.is_empty() {
            families.entry(file.family.clone()).or_default().push(file);
        }
    }
    let mut groups: Vec<_> = families.into_values().collect();
    if let Some(i) = groups
        .iter()
        .position(|g| g.iter().any(|f| known.contains(&f.url)))
    {
        return groups.swap_remove(i);
    }
    let Ok(client) = Client::builder()
        .timeout(Duration::from_secs(6))
        .user_agent(concat!(
            "DownloadEverything/",
            env!("CARGO_PKG_VERSION"),
            " (Windows)"
        ))
        .build()
    else {
        return vec![];
    };
    let Some(reference) = known.first() else {
        return vec![];
    };
    let Some(reference) = sample(&client, reference).await else {
        return vec![];
    };
    groups.retain(|g| {
        g.iter().any(|f| {
            f.section != "icon"
                && (f.width == 0 || f.width >= 120)
                && (f.height == 0
                    || f.width == 0
                    || (f.width as f32 / f.height as f32 / reference.ratio - 1.).abs() < 0.045)
        })
    });
    groups.sort_by_key(|g| std::cmp::Reverse(g.iter().map(|f| f.width).max().unwrap_or_default()));
    let mut tasks = tokio::task::JoinSet::new();
    for (idx, g) in groups.iter().take(8).enumerate() {
        let Some(img) = g.iter().min_by_key(|f| f.width.abs_diff(440)) else {
            continue;
        };
        let client = client.clone();
        let url = img.url.clone();
        tasks.spawn(async move { (idx, sample(&client, &url).await) });
    }
    let mut matches = vec![];
    while let Some(task) = tasks.join_next().await {
        if let Ok((idx, Some(candidate))) = task
            && let Some(score) = reference.distance(&candidate)
        {
            matches.push((idx, score));
        }
    }
    matches.sort_by(|a, b| a.1.total_cmp(&b.1));
    if let Some(&(idx, score)) = matches.first()
        && matches.get(1).is_none_or(|second| second.1 > score + 1.5)
    {
        return groups.swap_remove(idx);
    }
    vec![]
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn compares_resized_photos_but_rejects_unrelated_images() {
        let make = |scale: u32, offset: u8| {
            let image = image::RgbImage::from_fn(128 * scale, 96 * scale, |x, y| {
                image::Rgb([(x / scale) as u8 + offset, (y / scale) as u8, 0u8])
            });
            let mut data = Cursor::new(vec![]);
            image.write_to(&mut data, image::ImageFormat::Png).unwrap();
            decode(data.into_inner()).unwrap()
        };
        let small = make(1, 0);
        assert!(small.distance(&make(3, 2)).is_some());
        assert!(small.distance(&make(2, 90)).is_none());
    }
}
