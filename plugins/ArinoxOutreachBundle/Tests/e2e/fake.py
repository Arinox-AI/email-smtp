"""Stands in for Hunter (HTTPS 443) and the reply mailbox (IMAP 1143). Test data only."""
import base64, email.utils, json, re, socketserver, ssl, threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

COMPANIES = [("acme.example", "Acme Works"), ("beta.example", "Beta Tools"), ("gamma.example", "Gamma Parts"), ("delta.example", "Delta Gears")]
PEOPLE = {
    "acme.example": [("ravi", "Ravi", "Kumar", True), ("neha", "Neha", "Shah", False)],
    "beta.example": [("meena", "Meena", "Iyer", True)],
    "gamma.example": [("sam", "Sam", "Rao", True), ("tara", "Tara", "Nair", False)],
    "delta.example": [("priya", "Priya", "Das", True)],
}

class Hunter(BaseHTTPRequestHandler):
    def answer(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def allowed(self):
        if self.headers.get("X-API-KEY") == "test-hunter-key":
            return True
        self.answer(401, {"errors": [{"details": "No user found for the API key supplied"}]})
        return False

    def do_POST(self):
        self.rfile.read(int(self.headers.get("Content-Length", 0)))
        if self.allowed():
            self.answer(200, {"data": [{"domain": d, "organization": n, "emails_count": {"personal": len(PEOPLE[d])}} for d, n in COMPANIES]})

    def do_GET(self):
        if not self.allowed():
            return
        domain = parse_qs(urlparse(self.path).query).get("domain", [""])[0]
        self.answer(200, {"data": {"emails": [
            {"value": f"{u}@{domain}", "type": "personal", "first_name": f, "last_name": l, "position": "Operations Head" if boss else "Manager",
             "seniority": "executive" if boss else "senior", "decision_maker": boss, "confidence": 95,
             "verification": {"status": "valid"}, "sources": [{"uri": f"https://{domain}/team"}]}
            for u, f, l, boss in PEOPLE.get(domain, [])]}})

def mail(sender, subject, body, extra=""):
    return (f"From: {sender}\r\nTo: outreach@main.example\r\nSubject: {subject}\r\nDate: {email.utils.formatdate()}\r\n"
            f"Message-ID: <{abs(hash((sender, subject)))}@fake>\r\nMIME-Version: 1.0\r\n{extra}"), body

plain = "Content-Type: text/plain; charset=UTF-8\r\n"
MESSAGES = [
    mail("Ravi Kumar <ravi@acme.example>", "Re: a quick idea", "Sounds useful, call me Friday.\r\n\r\nOn Tue, 29 Dec 2026, Arinox <emailer@send.example> wrote:\r\n> Reply 'stop' and I won't email again\r\n", plain),
    mail("meena@beta.example", "Re: a quick idea", "Stop.\r\n", plain),
    mail("sam@gamma.example", "Automatic reply: a quick idea", "I am away until Monday.\r\n", plain + "Auto-Submitted: auto-replied\r\n"),
    mail("mailer-daemon@mx.example", "Delivery failure", "Could not deliver.\r\n", plain),
    mail("someone@unrelated.example", "Invoice", "Please find attached.\r\n", plain),
    mail("priya@delta.example", "=?UTF-8?B?UmU6IGEgcXVpY2sgaWRlYQ==?=", "", "Content-Type: multipart/alternative; boundary=xx\r\n"),
]
ENCODED = base64.encodebytes(b"Please remove me from this list.\n").decode().replace("\n", "\r\n")

def quote(s):
    return "{%d}\r\n%s" % (len(s.encode()), s)

class Imap(socketserver.StreamRequestHandler):
    def send(self, line):
        self.wfile.write((line + "\r\n").encode())

    def handle(self):
        self.send("* OK [CAPABILITY IMAP4rev1] fake mailbox ready")
        while True:
            raw = self.rfile.readline()
            if not raw:
                return
            line = raw.decode().rstrip("\r\n")
            while (m := re.search(r"\{(\d+)\}$", line)):
                self.send("+ go on")
                literal = self.rfile.read(int(m.group(1))).decode()
                line = line[:m.start()] + '"' + literal + '"' + self.rfile.readline().decode().rstrip("\r\n")
            print("imap:", re.sub(r"(LOGIN \S+) .*", r"\1 ***", line))
            tag, command, *rest = line.split(" ", 2) + [""]
            command, args = command.upper(), rest[0] if rest else ""
            uid = command == "UID"
            if uid:
                command, _, args = args.partition(" ")
                command = command.upper()
            if command == "CAPABILITY":
                self.send("* CAPABILITY IMAP4rev1")
            elif command == "LOGIN" and "test-mail-password" not in args:
                self.send(f"{tag} NO [AUTHENTICATIONFAILED] wrong password")
                continue
            elif command in ("SELECT", "EXAMINE"):
                if "INBOX" not in args.upper():
                    self.send(f"{tag} NO no such folder")
                    continue
                self.send(f"* {len(MESSAGES)} EXISTS")
                self.send("* 0 RECENT")
                self.send("* FLAGS (\\Seen)")
                self.send("* OK [UIDVALIDITY 1] ok")
                self.send(f"{tag} OK [READ-ONLY] done")
                continue
            elif command == "SEARCH":
                self.send("* SEARCH " + " ".join(str(i + 1) for i in range(len(MESSAGES))))
            elif command == "FETCH":
                self.fetch(args)
            elif command == "LOGOUT":
                self.send("* BYE")
                self.send(f"{tag} OK done")
                return
            self.send(f"{tag} OK done")

    def fetch(self, args):
        which, _, items = args.partition(" ")
        numbers = []
        for part in which.split(","):
            a, _, b = part.partition(":")
            a = int(a)
            b = len(MESSAGES) if b == "*" else int(b or a)
            numbers += range(a, b + 1)
        for n in numbers:
            headers, body = MESSAGES[n - 1]
            multipart = "multipart" in headers
            out = [f"UID {n}"]
            upper = items.upper()
            if "FLAGS" in upper or "FAST" in upper or "ALL" == upper:
                out.append("FLAGS ()")
            if "INTERNALDATE" in upper or "FAST" in upper:
                out.append('INTERNALDATE "29-Dec-2026 10:00:00 +0000"')
            if "RFC822.SIZE" in upper or "FAST" in upper:
                out.append(f"RFC822.SIZE {len(headers) + len(body) + 100}")
            if "ENVELOPE" in upper:
                out.append("ENVELOPE (NIL NIL NIL NIL NIL NIL NIL NIL NIL NIL)")
            if "BODYSTRUCTURE" in upper:
                if multipart:
                    out.append(f'BODYSTRUCTURE (("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "BASE64" {len(ENCODED)} 1)("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "7BIT" 10 1) "ALTERNATIVE")')
                else:
                    out.append(f'BODYSTRUCTURE ("TEXT" "PLAIN" ("CHARSET" "UTF-8") NIL NIL "7BIT" {len(body)} 1)')
            for section in re.findall(r"BODY(?:\.PEEK)?\[([^\]]*)\]", items, re.I):
                if section.upper().startswith("HEADER"):
                    out.append(f"BODY[HEADER] {quote(headers + chr(13) + chr(10))}")
                elif section == "1":
                    out.append(f"BODY[1] {quote(ENCODED if multipart else body)}")
                else:
                    out.append(f"BODY[{section}] NIL")
            if re.search(r"RFC822\.HEADER", upper):
                out.append(f"RFC822.HEADER {quote(headers + chr(13) + chr(10))}")
            self.send(f"* {n} FETCH ({' '.join(out)})")

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True

threading.Thread(target=Server(("0.0.0.0", 1143), Imap).serve_forever, daemon=True).start()
web = ThreadingHTTPServer(("0.0.0.0", 443), Hunter)
context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
context.load_cert_chain("/cert/cert.pem", "/cert/key.pem")
web.socket = context.wrap_socket(web.socket, server_side=True)
print("fake Hunter and mailbox ready")
web.serve_forever()
