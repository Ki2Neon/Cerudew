//! Ordered subsequence search for short names, labels and aliases.
//! Scores are comparable across fields. Zero means no match.

pub(crate) fn normalize(s: &str) -> String {
    s.chars()
        .map(|c| match c {
            '！'..='～' => char::from_u32(c as u32 - 0xfee0).unwrap_or(c),
            'ァ'..='ヶ' => char::from_u32(c as u32 - 0x60).unwrap_or(c),
            _ => c,
        })
        .flat_map(char::to_lowercase)
        .collect()
}

pub struct Query {
    text: String,
    len: usize,
}

impl Query {
    pub fn new(query: &str) -> Self {
        let text = normalize(query);
        let len = text.chars().count();
        Self { text, len }
    }

    pub(crate) fn is_contained_in(&self, normalized: &str) -> bool {
        normalized.contains(&self.text)
    }

    pub fn score(&self, field: &str) -> u32 {
        self.score_normalized(&normalize(field))
    }

    /// Exact, prefix and contiguous matches occupy separate bands above
    /// abbreviated names. Count Unicode characters, not UTF-8 bytes.
    pub(crate) fn score_normalized(&self, field: &str) -> u32 {
        if self.len == 0 {
            return 1;
        }
        if field == self.text {
            return 1000;
        }
        let length = field.chars().count();
        if length < self.len {
            return 0;
        }
        let coverage = ratio(self.len, length, 180);
        if let Some(index) = field.find(&self.text) {
            if index == 0 {
                return 800 + coverage;
            }
            let boundary = field[..index].ends_with(|c: char| !c.is_alphanumeric());
            return 600 + coverage + u32::from(boundary) * 20;
        }

        // Greedily consume each character once. Reward adjacent runs and
        // segment starts, e.g. both "pa" and "ma" in "page_margin".
        let mut remaining = self.text.chars().peekable();
        let mut start = 0;
        let mut previous = None;
        let mut adjacent = 0;
        let mut boundaries = 0;
        let mut boundary = true;
        for (i, c) in field.chars().enumerate() {
            if remaining.next_if_eq(&c).is_some() {
                if previous.is_none() {
                    start = i;
                } else if previous == Some(i - 1) {
                    adjacent += 1;
                }
                boundaries += usize::from(boundary);
                if remaining.peek().is_none() {
                    return 2
                        + coverage
                        + ratio(self.len, i + 1 - start, 140)
                        + ratio(adjacent, self.len - 1, 120)
                        + ratio(boundaries, self.len, 90)
                        + ratio(1, start + 1, 50);
                }
                previous = Some(i);
            }
            boundary = !c.is_alphanumeric();
        }
        0
    }
}

fn ratio(part: usize, total: usize, weight: u32) -> u32 {
    (part as u64 * u64::from(weight) / total as u64) as u32
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn orders_exact_prefix_substring_and_abbreviated_matches() {
        let query = Query::new("ＰaＭa");
        let scores = [
            "pama",
            "pama_x",
            "x_pama",
            "page_margin",
            "page_margin_left",
            "padding_margin_left",
            "margin_page",
        ]
        .map(|field| query.score(field));
        assert!(scores.windows(2).all(|s| s[0] > s[1]), "{scores:?}");
        assert_eq!(scores.last(), Some(&0));
    }

    #[test]
    fn requires_distinct_ordered_characters_and_rewards_runs_and_boundaries() {
        assert_eq!(Query::new("pamaa").score("page_margin"), 0);
        assert_eq!(Query::new("mp").score("page_margin"), 0);
        assert!(Query::new("pm").score("page_margin") > Query::new("pm").score("pagexmargin"));
        assert!(Query::new("pama").score("page_margin") > Query::new("pama").score("p_agema_rin"));
        assert!(Query::new("文ズ").score("文字さいず") > 0);
        assert!(Query::new("📄白").score("📄の余白") > 0);
        assert_eq!(Query::new("").score("any"), Query::new("").score(""));
    }
}
