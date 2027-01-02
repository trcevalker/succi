#!/usr/bin/env bash
# X'in resmi API anahtarını (Bearer Token) sorar, dener ve kaydeder. Anahtar ekranda görünmez.
main() {
  local f=/opt/ink-mint-bot/.env key code
  [ "$(id -u)" = 0 ] && [ -f "$f" ] || { echo "Once botu kur, sonra root olarak tekrar dene."; exit 1; }
  read -rsp "Bearer Token'i yapistir, Enter'a bas (gorunmez): " key </dev/tty; echo
  key=$(printf %s "$key" | tr -d '[:space:]'); key=${key#Bearer}
  [[ $key =~ ^[A-Za-z0-9%_=.+/~-]{60,}$ ]] || { echo "Bu Bearer Token'a benzemiyor (gelen ${#key} karakter). Kaydedilmedi."; exit 1; }
  # Hiçbir tweet bulmayacak bir arama: ücret yazmaz. Anahtar komut satırında görünmesin diye ayar girişten verilir.
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -s -m 20 -K - -o /dev/null -w '%{http_code}' \
    'https://api.x.com/2/tweets/search/recent?query=from%3Ainkonchain%20%22zzqqinkbotdeneme%22')
  case $code in
    200) ;;
    401|403) echo "X bu anahtari kabul etmedi ($code). Bearer Token'i yeniden kopyala. Kaydedilmedi."; exit 1 ;;
    402) echo "Anahtar dogru ama bakiye yok. console.x.com'dan kredi yukleyip tekrar dene. Kaydedilmedi."; exit 1 ;;
    *) echo "X'ten yanit alinamadi ($code). Biraz sonra tekrar dene. Kaydedilmedi."; exit 1 ;;
  esac
  sed -i '/^X_BEARER=/d' "$f"
  [ -z "$(tail -c1 "$f")" ] || echo >> "$f"
  printf 'X_BEARER=%s\n' "$key" >> "$f"
  systemctl restart ink-mint-bot
  echo "✅ Anahtar calisiyor ve kaydedildi. Telegram'da /durum yaz: 'resmi API' gormelisin."
}
main "$@"
