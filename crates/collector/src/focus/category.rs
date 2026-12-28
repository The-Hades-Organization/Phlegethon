/// Category of a window class, as the panel shows it.
pub fn category(class: &str) -> &'static str {
    let class = class.to_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| class.starts_with(p));
    match class.as_str() {
        "gamescope" => "jogo",
        _ if starts(&["steam_app_", "steam_proton"]) => "jogo",
        "steam" | "lutris" | "heroic" | "bottles" => "launcher",
        "firefox"
        | "firefox-esr"
        | "librewolf"
        | "zen"
        | "chromium"
        | "google-chrome"
        | "google-chrome-stable"
        | "brave"
        | "brave-browser"
        | "vivaldi"
        | "vivaldi-stable"
        | "microsoft-edge" => "navegador",
        "code"
        | "code-oss"
        | "vscodium"
        | "dev.zed.zed"
        | "kitty"
        | "alacritty"
        | "foot"
        | "wezterm"
        | "org.wezfurlong.wezterm"
        | "ghostty"
        | "com.mitchellh.ghostty"
        | "konsole"
        | "org.kde.konsole"
        | "gnome-terminal"
        | "org.gnome.terminal"
        | "nvim"
        | "neovide" => "dev",
        _ if starts(&["jetbrains-"]) => "dev",
        "mpv" | "vlc" | "spotify" | "io.github.celluloid" | "totem" | "clementine" => "mídia",
        "discord"
        | "vesktop"
        | "webcord"
        | "telegram"
        | "org.telegram.desktop"
        | "signal"
        | "signal-desktop"
        | "slack"
        | "element"
        | "whatsapp"
        | "zoom" => "comunicação",
        "obsidian" | "logseq" | "zotero" | "evince" | "zathura" | "org.pwmt.zathura" => "produtividade",
        _ if starts(&["libreoffice"]) => "produtividade",
        _ => "outro",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_classes_in_any_case_and_the_rest_is_other() {
        for (class, expected) in [
            ("steam_app_42", "jogo"),
            ("steam_proton", "jogo"),
            ("Gamescope", "jogo"),
            ("Steam", "launcher"),
            ("Google-chrome", "navegador"),
            ("dev.zed.Zed", "dev"),
            ("jetbrains-idea", "dev"),
            ("Spotify", "mídia"),
            ("org.telegram.desktop", "comunicação"),
            ("libreoffice-writer", "produtividade"),
            ("steamwebhelper", "outro"),
            ("firefox-something", "outro"),
        ] {
            assert_eq!(category(class), expected, "{class}");
        }
    }
}
