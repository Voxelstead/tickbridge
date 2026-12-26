//! Expose the *same* centre-ray classifications as the counters in a
//! false-colour image. The backdrop has no labels and cannot accidentally
//! match a legend colour. This never changes picks, lighting or contrast.
use super::{Color, Outcome};
use serde::Deserialize;
use serde_json::{Value, json};

#[derive(Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(try_from = "Value")]
pub(in crate::render) enum Image {
    #[default]
    Off,
    Normal,
    Changes,
    Visibility,
}

impl TryFrom<Value> for Image {
    type Error = &'static str;
    fn try_from(v: Value) -> Result<Self, Self::Error> {
        match v {
            Value::Bool(false) => Ok(Self::Off),
            Value::Bool(true) => Ok(Self::Normal),
            Value::String(s) if s == "changes" => Ok(Self::Changes),
            Value::String(s) if s == "visibility" => Ok(Self::Visibility),
            _ => Err("invalid image mode"),
        }
    }
}

impl Image {
    pub fn enabled(self) -> bool {
        self != Self::Off
    }

    pub fn validate(self, targets: usize, before: bool) -> Outcome<()> {
        match self {
            Self::Changes if !before => Err("BEFORE_REQUIRED".into()),
            Self::Visibility if targets != 1 => Err("ONE_TARGET_REQUIRED".into()),
            Self::Changes if targets > 1 => Err("AMBIGUOUS_TARGET".into()),
            _ => Ok(()),
        }
    }

    pub(super) fn describe(self, targeted: bool, report: &mut Value) {
        if !matches!(self, Self::Changes | Self::Visibility) {
            return;
        }
        let cyan = Class::Gain.hex();
        let amber = Class::Loss.hex();
        let violet = Class::Uncertain.hex();
        let colors = if self == Self::Changes {
            json!({"gained":cyan,"lost":amber,"replaced":Class::Replacement.hex(),"uncertain":violet})
        } else {
            json!({"visible":cyan,"blocked":amber,"uncertain":violet})
        };
        report["legend"] =
            json!({"scope":if targeted{"targetFirstHits"}else{"firstHits"},"colors":colors});
    }
}

// Use distinct warm/cool hues. The matching counters stay in the response
// so no consumer needs to infer counts or confidence by decoding RGB.
#[derive(Clone, Copy)]
pub(super) enum Class {
    Context,
    Gain,
    Loss,
    Replacement,
    Uncertain,
}

impl Class {
    fn hex(self) -> String {
        let [r, g, b] = self.paint([0; 3]);
        format!("#{r:02x}{g:02x}{b:02x}")
    }

    pub(super) fn paint(self, [r, g, b]: Color) -> Color {
        match self {
            Self::Gain => [53, 231, 219],
            Self::Loss => [255, 168, 60],
            Self::Replacement => [248, 80, 128],
            Self::Uncertain => [174, 135, 255],
            Self::Context => {
                let v = 14 + ((u16::from(r) * 3 + u16::from(g) * 6 + u16::from(b)) / 32) as u8;
                [v, v + 6, v + 15]
            }
        }
    }
}
