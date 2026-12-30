#!/usr/bin/env bash
# Gruba neden bildirim gitmediğini gösterir. Hiçbir şeyi değiştirmez.
main() {
  local dir=/opt/ink-mint-bot
  clear 2>/dev/null
  echo "--- son bildirimler"
  journalctl -u ink-mint-bot --since "-3 days" --no-pager -o cat | grep -E "gruba|bildirim:|grup komutu" | tail -10 | cut -c1-150
  echo "--- durum"
  echo "bot: $(systemctl is-active ink-mint-bot), acilis: $(systemctl show -p ActiveEnterTimestamp --value ink-mint-bot), saat: $(date '+%H:%M %Z')"
  /opt/ink-node/bin/node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1])), g = Object.values(s.groups ?? {});
    console.log("kayitli grup:", g.length, "| konulu:", g.filter(Boolean).length, "| bekleyen bildirim:", s.outbox.length);' "$dir/state.json"
}
main "$@"
