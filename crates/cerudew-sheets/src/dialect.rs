//! Lower function calls only, preserving string literals, names and operators.
//! Volatile arguments are sampled once per *explicit* action, then persisted
//! independently so that '=B2+RAND()' still responds to an edit of B2.
use std::time::Duration;
pub struct Samples {
    now: f64,
    seed: u64,
}
impl Default for Samples {
    fn default() -> Self {
        let now = chrono::Local::now().naive_local().and_utc();
        Self {
            now: 25569.0
                + now.timestamp_millis() as f64 / Duration::from_secs(86400).as_millis() as f64,
            seed: now.timestamp_nanos_opt().unwrap_or(1) as u64,
        }
    }
}
impl Samples {
    fn sample(&mut self, name: &str) -> String {
        match name {
            "TODAY" => self.now.floor().to_string(),
            "NOW" => self.now.to_string(),
            _ => {
                self.seed = self
                    .seed
                    .wrapping_mul(6364136223846793005)
                    .wrapping_add(1442695040888963407);
                ((self.seed >> 11) as f64 / (1u64 << 53) as f64).to_string()
            }
        }
    }
}
pub struct Translator<'a> {
    pub google: bool,
    pub saved: &'a [String],
    pub values: Vec<String>,
    pub samples: &'a mut Samples,
}
fn quoted_end(s: &str, start: usize, marker: u8) -> usize {
    let b = s.as_bytes();
    let mut i = start + 1;
    while i < b.len() {
        if b[i] == marker {
            if b.get(i + 1) == Some(&marker) {
                i += 2;
                continue;
            }
            return i + 1;
        }
        i += 1;
    }
    i
}
pub fn arguments(s: &str) -> Option<(Vec<&str>, usize)> {
    let b = s.as_bytes();
    let mut depth = 0;
    let mut from = 0;
    let mut i = 0;
    let mut args = vec![];
    while i < b.len() {
        match b[i] {
            b'"' | b'\'' => {
                i = quoted_end(s, i, b[i]);
                continue;
            }
            b'(' | b'{' => depth += 1,
            b')' if depth == 0 => {
                if from != 0 || !s[from..i].trim().is_empty() {
                    args.push(s[from..i].trim());
                }
                return Some((args, i + 1));
            }
            b')' | b'}' => depth -= 1,
            b',' if depth == 0 => {
                args.push(s[from..i].trim());
                from = i + 1;
            }
            _ => {}
        }
        i += 1;
    }
    None
}
fn too_large(h: &str, w: &str) -> bool {
    let count = |s: &str| s.parse::<f64>().unwrap_or(1.0).max(1.0);
    count(h) * count(w) > cerudew_core::sheets::MAX_CELLS as f64
}

fn criterion(range: &str, criterion: &str) -> String {
    if let Some(text) = criterion
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
    {
        for op in ["<>", ">=", "<=", ">", "<", "="] {
            if let Some(rhs) = text.strip_prefix(op) {
                if rhs.parse::<f64>().is_ok_and(f64::is_finite) {
                    return format!("({range}{op}{rhs})");
                }
                return format!(r#"({range}{op}"{rhs}")"#);
            }
        }
    }
    format!("({range}=({criterion}))")
}
impl Translator<'_> {
    pub fn translate(&mut self, s: &str, depth: usize) -> String {
        if depth > 56 || s.len() > 32768 {
            return "#NUM!".into();
        }
        let mut out = String::new();
        let b = s.as_bytes();
        let mut i = 0;
        while i < b.len() {
            if matches!(b[i], b'"' | b'\'') {
                let end = quoted_end(s, i, b[i]);
                out.push_str(&s[i..end]);
                i = end;
                continue;
            }
            if b[i].is_ascii_alphabetic() || b[i] == b'_' {
                let start = i;
                while b
                    .get(i)
                    .is_some_and(|c| c.is_ascii_alphanumeric() || *c == b'.' || *c == b'_')
                {
                    i += 1;
                }
                if b.get(i) == Some(&b'(') {
                    if let Some((args, used)) = arguments(&s[i + 1..]) {
                        let name = s[start..i].to_ascii_uppercase();
                        let args = args
                            .into_iter()
                            .map(|v| self.translate(v, depth + 1))
                            .collect::<Vec<_>>();
                        out.push_str(&self.call(&name, &args));
                        i += 1 + used;
                        if out.len() > 131072 {
                            return "#NUM!".into();
                        }
                        continue;
                    }
                }
                out.push_str(&s[start..i]);
                continue;
            }
            let ch = s[i..].chars().next().unwrap();
            out.push(ch);
            i += ch.len_utf8();
        }
        out
    }
    fn call(&mut self, name: &str, args: &[String]) -> String {
        let list = || args.join(",");
        let at = |i: usize, d: &str| args.get(i).cloned().unwrap_or_else(|| d.to_string());
        let value = || at(0, "");
        match name {
            "RANDARRAY" if args.len() <= 5 => {
                // Store one sample, not one per spilled cell. Row-major
                // positions stay deterministic during dependent edits.
                let seed = self.call("RAND", &[]);
                let height = at(0, "1");
                let width = at(1, "1");
                if too_large(&height, &width) {
                    return "#NUM!".into();
                }
                let low = at(2, "0");
                let high = at(3, "1");
                let whole = at(4, "FALSE");
                let unit = format!("MOD(SIN(rr*12.9898+cc*74.79+{seed}*78.233)*43758.5453,1)");
                format!("MAKEARRAY({height},{width},LAMBDA(rr,cc,LET(_unit,{unit},IF(({low})>({high}),#VALUE!,IF({whole},INT(_unit*(({high})-({low})+1))+({low}),_unit*(({high})-({low}))+({low}))))))")
            }
            "NOW" | "TODAY" | "RAND" | "RANDBETWEEN"
                if (name != "RANDBETWEEN" && args.is_empty())
                    || (name == "RANDBETWEEN" && args.len() == 2) =>
            {
                let v = self
                    .saved
                    .get(self.values.len())
                    .and_then(|v| v.parse::<f64>().ok())
                    .filter(|v| v.is_finite())
                    .map(|x| x.to_string())
                    .unwrap_or_else(|| self.samples.sample(name));
                self.values.push(v.clone());
                if name == "RANDBETWEEN" && args.len() == 2 {
                    format!("LET(_lo,CEILING.MATH({0}),_hi,FLOOR.MATH({1}),IF(_lo>_hi,#NUM!,INT((_hi-_lo+1)*{v})+_lo))", args[0], args[1])
                } else {
                    v
                }
            }
            "ARRAYFORMULA" if args.len() == 1 => format!("({})", value()),
            "FILTER" if self.google && args.len() >= 2 => {
                format!("FILTER({},({}))", args[0], args[1..].join(")*("))
            }
            "SORT" if self.google && args.len() >= 3 && args.len() % 2 == 1 => {
                let args = args[1..]
                    .chunks_exact(2)
                    .map(|pair| {
                        let order = if pair[1].eq_ignore_ascii_case("false") {
                            "-1"
                        } else {
                            "1"
                        };
                        format!("INDEX({},0,{}),{order}", value(), pair[0])
                    })
                    .collect::<Vec<_>>();
                format!("SORTBY({},{})", value(), args.join(","))
            }
            "REGEXMATCH" => format!("REGEXTEST({})", list()),
            "SPLIT" if args.len() >= 2 => {
                let delimiter = &args[1];
                let sep = if !at(2, "TRUE").eq_ignore_ascii_case("false")
                    && delimiter.starts_with('"')
                    && delimiter.ends_with('"')
                    && delimiter.len() > 3
                {
                    let chars = delimiter
                        .trim_matches('"')
                        .chars()
                        .map(|c| format!("\"{c}\""))
                        .collect::<Vec<_>>()
                        .join(",");
                    format!("{{{chars}}}")
                } else {
                    delimiter.clone()
                };
                format!("TEXTSPLIT({},{sep},,{})", value(), at(3, "TRUE"))
            }
            "JOIN" if args.len() >= 2 => {
                format!("TEXTJOIN({},FALSE,{})", args[0], args[1..].join(","))
            }
            "FLATTEN" if !args.is_empty() => {
                let cols = args
                    .iter()
                    .map(|value| format!("TOCOL({value})"))
                    .collect::<Vec<_>>();
                format!("VSTACK({})", cols.join(","))
            }
            "ISEMAIL" if args.len() == 1 => format!(
                r#"REGEXTEST({},"^[^@\s]+@[^@\s.]+(\.[^@\s.]+)+$")"#,
                value()
            ),
            "ISURL" if args.len() == 1 => format!(
                r#"REGEXTEST({},"(?i)^(https?://|ftp://)?[a-z0-9-]+(\.[a-z0-9-]+)+(:[0-9]+)?([/?#][^\s]*)?$")"#,
                value()
            ),
            "AVERAGE.WEIGHTED" if args.len() >= 2 && args.len().is_multiple_of(2) => {
                let values = args
                    .chunks_exact(2)
                    .map(|a| format!("SUMPRODUCT({},{})", a[0], a[1]))
                    .collect::<Vec<_>>()
                    .join("+");
                let weights = args
                    .iter()
                    .skip(1)
                    .step_by(2)
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(",");
                format!("IF(MIN({weights})<0,#NUM!,({values})/SUM({weights}))")
            }
            "COUNTUNIQUEIFS" if args.len() >= 3 && args.len() % 2 == 1 => {
                let filters = args[1..]
                    .chunks_exact(2)
                    .map(|p| criterion(&p[0], &p[1]))
                    .collect::<Vec<_>>()
                    .join("*");
                format!(
                    "IFERROR(ROWS(UNIQUE(FILTER(TOCOL({0}),TOCOL(({0}<>\x22\x22)*{filters})))),0)",
                    value()
                )
            }
            "ARRAY_CONSTRAIN" if args.len() == 3 => format!("TAKE({})", list()),
            "SORTN" if args.len() >= 2 => format!(
                "TAKE(SORT({},{},{}),{})",
                value(),
                at(3, "1"),
                if at(4, "TRUE").eq_ignore_ascii_case("false") {
                    "-1"
                } else {
                    "1"
                },
                args[1]
            ),
            "COUNTUNIQUE" => format!("COUNTA(UNIQUE(TOCOL(VSTACK({}),1)))", list()),
            "UNARY_MINUS" => format!("(-{})", value()),
            "UNARY_PERCENT" => format!("({}/100)", value()),
            "MINUS" | "ADD" | "MULTIPLY" | "DIVIDE" | "EQ" | "NE" | "GT" | "GTE" | "LT" | "LTE"
                if args.len() == 2 =>
            {
                let op = match name {
                    "MINUS" => "-",
                    "ADD" => "+",
                    "MULTIPLY" => "*",
                    "DIVIDE" => "/",
                    "EQ" => "=",
                    "NE" => "<>",
                    "GT" => ">",
                    "GTE" => ">=",
                    "LT" => "<",
                    _ => "<=",
                };
                format!("(({}){op}({}))", args[0], args[1])
            }
            "TO_TEXT" => format!("VALUETOTEXT({})", value()),
            "TO_PURE_NUMBER" => format!("VALUE({})", value()),
            "TO_DATE" | "TO_PERCENT" | "TO_DOLLARS" => format!("({})", value()),
            "ISBETWEEN" if args.len() >= 3 => format!(
                "AND({}{}{},{}{}{})",
                value(),
                if at(3, "TRUE").eq_ignore_ascii_case("false") {
                    ">"
                } else {
                    ">="
                },
                args[1],
                value(),
                if at(4, "TRUE").eq_ignore_ascii_case("false") {
                    "<"
                } else {
                    "<="
                },
                args[2]
            ),
            "SEQUENCE" | "MAKEARRAY" | "EXPAND" => {
                let i = usize::from(name == "EXPAND");
                if too_large(&at(i, "1"), &at(i + 1, "1")) {
                    return "#NUM!".into();
                }
                format!("{name}({})", list())
            }
            _ => format!("{name}({})", list()),
        }
    }
}

/// A conversion is a number with a presentation hint only when it is the
/// entire expression. A user-selected cell or column format takes priority.
pub fn display_format(formula: &str) -> Option<&'static str> {
    let (name, body) = formula.strip_prefix('=')?.trim().split_once('(')?;
    let code = match name.trim().to_ascii_uppercase().as_str() {
        "TO_DATE" => "date",
        "TO_PERCENT" => "percent2",
        "TO_DOLLARS" => "dollar2",
        _ => return None,
    };
    let (_, end) = arguments(body)?;
    (end == body.len()).then_some(code)
}

/// Bound parser work before passing a formula from an untrusted Markdown
/// document to a recursive expression parser. Operators inside strings and
/// quoted sheet names do not contribute to the syntax budget.
pub fn bounded(formula: &str) -> bool {
    if formula.len() > 32768 {
        return false;
    }
    let mut depth = 0usize;
    let mut operators = 0;
    let mut i = 0;
    while i < formula.len() {
        let c = formula.as_bytes()[i];
        match c {
            b'"' | b'\'' => {
                i = quoted_end(formula, i, c);
                continue;
            }
            b'(' | b'{' => {
                depth += 1;
                if depth > 60 {
                    return false;
                }
            }
            b')' | b'}' => depth = depth.saturating_sub(1),
            b'+' | b'-' | b'*' | b'/' | b'^' | b'&' | b'%' | b'<' | b'>' | b'=' => {
                operators += 1;
                if operators > 512 {
                    return false;
                }
            }
            _ => {}
        }
        i += 1;
    }
    true
}
