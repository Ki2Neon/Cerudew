//! Decisions for an interactive installation. The runtime never asks for updates.
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum LocalModel {
    Missing,
    Unrecognized,
    Verified(u32),
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ModelOffer {
    Install,
    Repair,
    Update { from: u32, to: u32 },
    Keep,
}

impl LocalModel {
    /// An unreachable catalogue must not turn a working installation into
    /// a repair or downgrade request. Generation numbers belong to the model.
    pub fn offer(self, latest: Option<u32>) -> ModelOffer {
        match (self, latest) {
            (Self::Missing, _) => ModelOffer::Install,
            (Self::Unrecognized, _) => ModelOffer::Repair,
            (Self::Verified(from), Some(to)) if to > from => ModelOffer::Update { from, to },
            (Self::Verified(_), _) => ModelOffer::Keep,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_newer_compatible_releases_prompt_existing_users() {
        let current = LocalModel::Verified(2);
        for version in [None, Some(1), Some(2)] {
            assert_eq!(current.offer(version), ModelOffer::Keep);
        }
        assert_eq!(
            current.offer(Some(3)),
            ModelOffer::Update { from: 2, to: 3 }
        );
        assert_eq!(LocalModel::Missing.offer(None), ModelOffer::Install);
        assert_eq!(LocalModel::Unrecognized.offer(Some(2)), ModelOffer::Repair);
    }
}
