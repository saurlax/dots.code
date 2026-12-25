const full = `████    ████       ▄▄          ▄▄                                    ▄▄
████    ████   ▄▄▄▄██  ▄▄▄▄▄  ▄██▄▄▄  ▄▄▄▄▄▄     ▄▄▄▄▄▄  ▄▄▄▄▄   ▄▄▄▄██  ▄▄▄▄▄
    ████      ██▀▀▀██ ██▀▀▀██ ▀██▀▀▀ ██▀▀▀▀▀    ██▀▀▀▀▀ ██▀▀▀██ ██▀▀▀██ ██▀▀▀██
    ████      ██   ██ ██   ██  ██     ▀████▄    ██      ██   ██ ██   ██ ██▀▀▀▀▀
████    ████  ██▄▄▄██ ██▄▄▄██  ██▄▄▄ ▄▄▄▄▄██ ▄▄ ██▄▄▄▄▄ ██▄▄▄██ ██▄▄▄██ ██▄▄▄▄▄
████    ████   ▀▀▀▀▀▀  ▀▀▀▀▀    ▀▀▀▀ ▀▀▀▀▀▀  ▀▀  ▀▀▀▀▀▀  ▀▀▀▀▀   ▀▀▀▀▀▀  ▀▀▀▀▀▀`;

const compact = `██  ██
  ██    dots.code
██  ██`;

const ascii = `##  ##
  ##    dots.code
##  ##`;

export function banner(columns: number, rows: number, plain: boolean): string {
  if (columns < 18 || rows < 8) return columns >= 10 ? "dots.code" : "";
  if (plain) return ascii;
  return columns >= 80 && rows >= 20 ? full : compact;
}
