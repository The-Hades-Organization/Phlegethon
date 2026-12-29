/// Category of a window class, as the panel shows it.
pub fn category(class: &str) -> &'static str {
    let class = class.to_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| class.starts_with(p));
    match class.as_str() {
        "gamescope" => "game",
        _ if starts(&["steam_app_", "steam_proton"]) => "game",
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
        | "microsoft-edge" => "browser",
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
        "mpv" | "vlc" | "spotify" | "io.github.celluloid" | "totem" | "clementine" => "media",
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
        | "zoom" => "communication",
        "obsidian" | "logseq" | "zotero" | "evince" | "zathura" | "org.pwmt.zathura" => "productivity",
        _ if starts(&["libreoffice"]) => "productivity",
        _ => "other",
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn known_classes_in_any_case_and_the_rest_is_other() {
        for (class, expected) in [
            ("steam_app_42", "game"),
            ("steam_proton", "game"),
            ("Gamescope", "game"),
            ("Steam", "launcher"),
            ("Google-chrome", "browser"),
            ("dev.zed.Zed", "dev"),
            ("jetbrains-idea", "dev"),
            ("Spotify", "media"),
            ("org.telegram.desktop", "communication"),
            ("libreoffice-writer", "productivity"),
            ("steamwebhelper", "other"),
            ("firefox-something", "other"),
        ] {
            assert_eq!(category(class), expected, "{class}");
        }
    }
}
