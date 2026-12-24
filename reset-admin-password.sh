#!/bin/bash
# Sets a new password for the local Mautic "admin" user and clears the login lockout.
# The password is read hidden, sent over stdin, and never printed or saved in plain text.
set -euo pipefail
cd "$(dirname "$0")"

while :; do
  read -rsp "New Mautic admin password (12-72 characters, hidden): " p1; echo
  read -rsp "Type it again: " p2; echo
  if [ "$p1" != "$p2" ]; then echo "They don't match, try again."; continue; fi
  if [ "${#p1}" -lt 12 ] || [ "$(printf %s "$p1" | wc -c)" -gt 72 ]; then echo "Use 12 to 72 characters, try again."; continue; fi
  break
done

printf %s "$p1" | docker compose exec -T --user www-data mautic_web php -r '
  $pw = stream_get_contents(STDIN);
  include "/var/www/html/config/local.php";
  $db = new PDO("mysql:host={$parameters["db_host"]};port={$parameters["db_port"]};dbname={$parameters["db_name"]}", $parameters["db_user"], $parameters["db_password"], [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
  $table = ($parameters["db_table_prefix"] ?? "")."users";
  $db->prepare("UPDATE $table SET password = ? WHERE username = ?")->execute([password_hash($pw, PASSWORD_BCRYPT, ["cost" => 13]), "admin"]);
  $q = $db->prepare("SELECT password FROM $table WHERE username = ?"); $q->execute(["admin"]);
  if (!password_verify($pw, (string) $q->fetchColumn())) { fwrite(STDERR, "Password was NOT saved.\n"); exit(1); }
'
unset p1 p2
docker compose exec -T --user www-data --workdir /var/www/html mautic_web php bin/console cache:pool:clear cache.rate_limiter >/dev/null
echo "Done. Log in at http://localhost:8080/s/login with username: admin"
