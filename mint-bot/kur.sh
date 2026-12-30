#!/usr/bin/env bash
# Ubuntu/Debian sunucuya kurar ve 7/24 çalıştırır. Güncellemek için aynı komutu yeniden çalıştır.
set -euo pipefail
export HOME=${HOME:-/root} # sunucu ilk açılırken tanımlı olmayabilir
main() {
  local dir=/opt/ink-mint-bot branch=${BRANCH:-claude/great-maxwell-m011ft} tmp arch file token
  [ "$(id -u)" = 0 ] || { echo "Root olarak çalıştır (sudo -i yazıp tekrar dene)."; exit 1; }
  command -v systemctl >/dev/null || { echo "Bu sunucuda systemd yok, Ubuntu seç."; exit 1; }
  tmp=$(mktemp -d); trap "rm -rf '$tmp'" EXIT

  echo "1/4 Gerekli programlar kuruluyor..."
  apt-get -o DPkg::Lock::Timeout=300 update -qq
  DEBIAN_FRONTEND=noninteractive apt-get -o DPkg::Lock::Timeout=300 install -y -qq curl ca-certificates xz-utils >/dev/null
  case $(uname -m) in x86_64) arch=x64 ;; aarch64) arch=arm64 ;; *) echo "Desteklenmeyen işlemci: $(uname -m)"; exit 1 ;; esac
  if [ ! -x /opt/ink-node/bin/node ]; then
    curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt -o "$tmp/sums"
    file=$(awk '{print $2}' "$tmp/sums" | grep -E "^node-v[0-9.]+-linux-$arch\.tar\.xz$")
    curl -fsSL "https://nodejs.org/dist/latest-v22.x/$file" -o "$tmp/$file"
    (cd "$tmp" && grep " $file\$" sums | sha256sum -c --quiet -)
    mkdir -p /opt/ink-node && tar -xJf "$tmp/$file" -C /opt/ink-node --strip-components=1
  fi
  export PATH=/opt/ink-node/bin:$PATH

  echo "2/4 Bot indiriliyor..."
  curl -fsSL "https://codeload.github.com/trcevalker/succi/tar.gz/refs/heads/$branch" -o "$tmp/bot.tgz"
  mkdir "$tmp/src" && tar -xzf "$tmp/bot.tgz" -C "$tmp/src" --strip-components=1
  mkdir -p "$dir" && cp -r "$tmp/src/mint-bot/." "$dir/"
  (cd "$dir" && npm ci --omit=dev --silent --no-fund --no-audit)

  echo "3/4 Ayarlar..."
  if [ ! -f "$dir/.env" ]; then
    # Token önceden BOT_TOKEN ile verildiyse sormadan kurar. Fazladan metin yapıştırılsa da token içinden ayıklanır.
    local re='[0-9]{6,}:[A-Za-z0-9_-]{30,}' line=${BOT_TOKEN:-}
    until [[ $line =~ $re ]]; do
      [ -z "${BOT_TOKEN:-}" ] || { echo "BOT_TOKEN hatali."; exit 1; }
      [ -z "$line" ] || echo "Gelen ${#line} karakterde token yok (ornek: 1234567890:AAH...)."
      read -rsp "BotFather token'ini yapistir, Enter'a bas (gorunmez): " line </dev/tty; echo
    done
    token=${BASH_REMATCH[0]}
    (umask 077; sed "s/^BOT_TOKEN=.*/BOT_TOKEN=$token/" "$dir/.env.example" > "$dir/.env")
  fi
  sed -i 's/^DEV_MIN_USD=200000$/DEV_MIN_USD=25000/' "$dir/.env" # eski varsayılan, elle değiştirilen değere dokunulmaz
  id inkbot >/dev/null 2>&1 || useradd --system --home-dir "$dir" --shell /usr/sbin/nologin inkbot
  chown -R inkbot: "$dir"

  echo "4/4 Başlatılıyor..."
  cat > /etc/systemd/system/ink-mint-bot.service <<UNIT
[Unit]
Description=Ink erken alim botu
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
User=inkbot
WorkingDirectory=$dir
ExecStart=/opt/ink-node/bin/node bot.js
Restart=always
RestartSec=15
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$dir

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable --quiet ink-mint-bot
  systemctl restart ink-mint-bot
  sleep 6
  if systemctl is-active --quiet ink-mint-bot; then
    echo; echo "✅ Bot çalışıyor. Şimdi Telegram'da kendi botuna /start yaz."
  else
    echo; echo "❌ Bot başlamadı. Son kayıtlar:"; journalctl -u ink-mint-bot -n 15 --no-pager
    echo "Token yanlışsa: rm $dir/.env yaz ve kurulum komutunu tekrar çalıştır."; exit 1
  fi
}
main "$@"
