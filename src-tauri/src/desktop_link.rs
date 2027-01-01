//! Public links select a catalog entry or an existing conversation. They cannot select a device, supply a
//! package URL, change permissions, or execute any installation operation.

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) enum DesktopLink {
    Plugin(String),
    Conversation(String),
}

impl DesktopLink {
    pub(crate) fn parse(url: &str) -> Option<Self> {
        // Only a single conversation ID. Never forward a query, device, arbitrary
        // route or percent-encoded path from another process to the WebView.
        if let Some(id) = url.strip_prefix("kivio://chat/") {
            let suffix = id.strip_prefix("conv_")?;
            return (!suffix.is_empty()
                && suffix.len() <= 128
                && suffix
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_')))
            .then(|| Self::Conversation(id.to_owned()));
        }
        // Match the complete ASCII spelling and the registry's exact ID grammar.
        // Neither URL-decoding nor turning the incoming URL into a WebView URL is needed.
        let id = url.strip_prefix("kivio://plugins/")?;
        if id.len() > 64
            || !id.split('-').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
            })
        {
            return None;
        }
        Some(Self::Plugin(id.to_owned()))
    }

    pub(crate) fn from_args(args: &[String]) -> Option<Self> {
        let [_, url] = args else { return None };
        Self::parse(url)
    }

    pub(crate) fn route(&self) -> String {
        match self {
            Self::Plugin(id) => format!("chat/plugins/{id}"),
            Self::Conversation(id) => format!("chat/{id}"),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::DesktopLink;

    #[test]
    fn selects_only_a_catalog_entry() {
        let args = [
            "Kivio Desktop".to_owned(),
            "kivio://plugins/github-2".to_owned(),
        ];
        assert_eq!(
            DesktopLink::from_args(&args).unwrap().route(),
            "chat/plugins/github-2"
        );
        let limit = format!("kivio://plugins/{}", "p".repeat(64));
        assert!(DesktopLink::parse(&limit).is_some());
        assert!(DesktopLink::parse(&(limit + "x")).is_none());
    }

    #[test]
    fn conversation_links_are_navigation_only() {
        let args = ["kivio".into(), "kivio://chat/conv_A-b_1".into()];
        assert_eq!(
            DesktopLink::from_args(&args).unwrap().route(),
            "chat/conv_A-b_1"
        );
        for suffix in [
            "",
            "conv_",
            "settings",
            "conv_a/b",
            "conv_a%2fb",
            "conv_a?env=x",
            "conv_a#chat",
            "conv_a\n",
        ] {
            assert!(DesktopLink::parse(&format!("kivio://chat/{suffix}")).is_none());
        }
        assert!(DesktopLink::parse(&format!("kivio://chat/conv_{}", "a".repeat(129))).is_none());
    }

    #[test]
    fn rejects_extra_arguments_and_untrusted_parameters() {
        let url = "kivio://plugins/github";
        assert!(DesktopLink::from_args(&["kivio".into(), url.into(), "--force".into()]).is_none());
        assert!(DesktopLink::from_args(&["kivio".into(), "--from-autostart".into()]).is_none());
        for input in [
            "https://plugins/github",
            "kivio://plugins",
            "kivio://plugins/",
            "kivio://other/plugins/github",
            "kivio://plugins@example.com/github",
            "kivio://plugins/github?action=install",
            "kivio://plugins/github#other",
            "kivio://plugins/github&device=x",
            "kivio://plugins/a/b",
            "kivio://plugins/-a",
            "kivio://plugins/a-",
            "kivio://plugins/a--b",
            "kivio://plugins/a%2fb",
            "kivio://plugins/GitHub",
            "kivio://plugins/github\n",
            "kivio://plugins/../github",
            "kivio://plugins/冒名",
        ] {
            assert!(DesktopLink::parse(input).is_none(), "{input}");
        }
    }
}
