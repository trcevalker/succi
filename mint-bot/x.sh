#!/usr/bin/env bash
# X okuma anahtarını sorar, dener ve kaydeder: XFlux anahtarı (xflux_...) ya da X'in resmi Bearer Token'i. Anahtar ekranda görünmez.
main() {
  local f=/opt/ink-mint-bot/.env key code name url
  [ "$(id -u)" = 0 ] && [ -f "$f" ] || { echo "Once botu kur, sonra root olarak tekrar dene."; exit 1; }
  read -rsp "Anahtari yapistir, Enter'a bas (gorunmez): " key </dev/tty; echo
  key=$(printf %s "$key" | tr -d '[:space:]'); key=${key#Bearer}
  if [[ $key =~ ^xflux_[A-Za-z0-9_-]{8,}$ ]]; then
    name=XFLUX_KEY; url='https://www.xfluxapi.com/api/v1/users/inkonchain/tweets?limit=5'
  elif [[ $key =~ ^[A-Za-z0-9%_=.+/~-]{60,}$ ]]; then # hiçbir tweet bulmayacak arama: ücret yazmaz
    name=X_BEARER; url='https://api.x.com/2/tweets/search/recent?query=from%3Ainkonchain%20%22zzqqinkbotdeneme%22'
  else echo "Bu bir anahtara benzemiyor (gelen ${#key} karakter). Kaydedilmedi."; exit 1; fi
  # Anahtar komut satırında görünmesin diye ayar girişten verilir.
  code=$(printf 'header = "Authorization: Bearer %s"\n' "$key" | curl -s -m 30 -K - -o /dev/null -w '%{http_code}' "$url")
  case $code in
    200) ;;
    401|403) echo "Anahtar kabul edilmedi ($code). Yeniden kopyala. Kaydedilmedi."; exit 1 ;;
    402) echo "Anahtar dogru ama bakiye yok. Kaydedilmedi."; exit 1 ;;
    *) echo "Yanit alinamadi ($code). Biraz sonra tekrar dene. Kaydedilmedi."; exit 1 ;;
  esac
  sed -i "/^$name=/d" "$f"
  [ -z "$(tail -c1 "$f")" ] || echo >> "$f"
  printf '%s=%s\n' "$name" "$key" >> "$f"
  systemctl restart ink-mint-bot
  echo "✅ Anahtar calisiyor ve kaydedildi. Telegram'da /durum yaz: X kontrolu satirinda ✅ gormelisin."
}
main "$@"
