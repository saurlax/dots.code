const full = `████    ████       ▄▄          ▄▄                                    ▄▄
████    ████   ▄▄▄▄██  ▄▄▄▄▄  ▄██▄▄▄  ▄▄▄▄▄▄     ▄▄▄▄▄▄  ▄▄▄▄▄   ▄▄▄▄██  ▄▄▄▄▄
    ████      ██▀▀▀██ ██▀▀▀██ ▀██▀▀▀ ██▀▀▀▀▀    ██▀▀▀▀▀ ██▀▀▀██ ██▀▀▀██ ██▀▀▀██
    ████      ██   ██ ██   ██  ██     ▀████▄    ██      ██   ██ ██   ██ ██▀▀▀▀▀
████    ████  ██▄▄▄██ ██▄▄▄██  ██▄▄▄ ▄▄▄▄▄██    ██▄▄▄▄▄ ██▄▄▄██ ██▄▄▄██ ██▄▄▄▄▄
████    ████   ▀▀▀▀▀▀  ▀▀▀▀▀    ▀▀▀▀ ▀▀▀▀▀▀      ▀▀▀▀▀▀  ▀▀▀▀▀   ▀▀▀▀▀▀  ▀▀▀▀▀▀`;

const compact = `██  ██
  ██    Dots Code
██  ██`;

const ascii = `##  ##
  ##    Dots Code
##  ##`;

export function banner(columns: number, rows: number, plain: boolean): string {
  if (columns < 18 || rows < 8) return columns >= 10 ? "Dots Code" : "";
  if (plain) return ascii;
  return columns >= 80 && rows >= 20 ? full : compact;
}
