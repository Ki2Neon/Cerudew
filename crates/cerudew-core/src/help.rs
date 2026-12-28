//! Local help index. Stable result order follows the handbook within a rank.
use crate::fuzzy::{normalize, Query};
use std::cmp::Reverse;

#[derive(Default)]
pub struct HelpIndex(Vec<[String; 3]>);

impl HelpIndex {
    pub fn new(rows: Vec<[String; 3]>) -> Self {
        Self(
            rows.into_iter()
                .map(|fields| fields.map(|s| normalize(&s)))
                .collect(),
        )
    }

    pub fn find(&self, query: &str) -> Vec<u32> {
        let words: Vec<_> = query.split_whitespace().map(Query::new).collect();
        let mut hits: Vec<_> = self
            .0
            .iter()
            .enumerate()
            .filter_map(|(i, [title, keys, body])| {
                let mut rank = 0u64;
                for word in &words {
                    // Keep unrelated keywords separate. Long paragraphs and
                    // examples are useful for literal matches only.
                    let score = keys
                        .split_whitespace()
                        .map(|key| word.score_normalized(key))
                        .chain([word.score_normalized(title)])
                        .max()
                        .unwrap_or(0);
                    if score > 0 {
                        rank += u64::from(score);
                    } else if word.is_contained_in(body) {
                        rank += 1;
                    } else {
                        return None;
                    }
                }
                Some((Reverse(rank), i as u32))
            })
            .collect();
        hits.sort_unstable();
        hits.into_iter().map(|(_, i)| i).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn abbreviations_match_one_field_and_keep_multi_word_filtering() {
        let index = HelpIndex::new(vec![
            ["余白 上".into(), "page_margin_top".into(), "用紙".into()],
            ["余白".into(), "page_margin".into(), "用紙".into()],
            ["別項目".into(), "page margin".into(), "page_margin".into()],
        ]);
        assert_eq!(index.find("pama 用紙"), [1, 0]);
        assert_eq!(index.find("page_margin"), [1, 0, 2]);
        assert_eq!(index.find("pamt 用紙"), [0]);
    }

    #[test]
    fn ranks_exact_and_partial_and_supports_bilingual_and_queries() {
        let index = HelpIndex::new(vec![
            ["Paper".into(), "用紙".into(), "font_size ヘッダー".into()],
            [
                "文字サイズ".into(),
                "font_size Font size".into(),
                "用紙".into(),
            ],
            [
                "文字サイズの使い方".into(),
                "recipes".into(),
                "ヘッダー".into(),
            ],
        ]);
        assert_eq!(index.find("ＦＯＮＴ＿ＳＩＺＥ"), [1, 0]);
        assert_eq!(index.find("文字サイズ"), [1, 2]);
        assert_eq!(index.find("用紙　へっだー"), [0]);
        // Each row has one exact keyword and one body match. Keep book order.
        assert_eq!(index.find("用紙 font_size"), [0, 1]);
        assert!(index.find("用紙 figure").is_empty());
    }
}
