import os, re, json, time, hmac, hashlib, secrets, smtplib, unicodedata
from email.message import EmailMessage
from contextlib import contextmanager
from urllib.parse import urlparse, unquote
import jwt, pymysql, requests
from datetime import datetime, timedelta
from fastapi import FastAPI, HTTPException, Header, Request, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

SECRET = os.environ["JWT_SECRET"]
APP_URL = os.environ.get("APP_URL", "http://localhost:8000").rstrip("/")
app = FastAPI()

def conn():
    u = urlparse(os.environ["DATABASE_URL"])
    kw = dict(host=u.hostname, port=u.port or 3306, user=unquote(u.username),
              password=unquote(u.password or ""), database=u.path.lstrip("/"),
              charset="utf8mb4", autocommit=True, cursorclass=pymysql.cursors.DictCursor)
    if os.environ.get("DB_SSL"):
        kw["ssl"] = {"fake_flag_to_enable_tls": True}
    return pymysql.connect(**kw)

@contextmanager
def db():
    c = conn()
    try:
        with c.cursor() as cur:
            yield cur
    finally:
        c.close()

@app.on_event("startup")
def schema():
    with db() as q:
        q.execute("""CREATE TABLE IF NOT EXISTS usuarios(
          id INT AUTO_INCREMENT PRIMARY KEY, nome VARCHAR(120) NOT NULL,
          email VARCHAR(190) NOT NULL UNIQUE, senha VARCHAR(255) NOT NULL,
          criado_em DATETIME DEFAULT CURRENT_TIMESTAMP)""")
        q.execute("""CREATE TABLE IF NOT EXISTS estados(
          usuario_id INT PRIMARY KEY, dados MEDIUMTEXT NOT NULL,
          atualizado_em DATETIME DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
          FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE)""")
        q.execute("""CREATE TABLE IF NOT EXISTS resets(
          id INT AUTO_INCREMENT PRIMARY KEY, usuario_id INT NOT NULL,
          token_hash CHAR(64) NOT NULL, expira DATETIME NOT NULL, usado TINYINT DEFAULT 0,
          INDEX(token_hash), FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE)""")
        q.execute("""CREATE TABLE IF NOT EXISTS assinaturas(
          id INT AUTO_INCREMENT PRIMARY KEY, usuario_id INT NOT NULL, plano VARCHAR(20) NOT NULL,
          valor DECIMAL(10,2) NOT NULL, status VARCHAR(20) NOT NULL, mp_payment_id VARCHAR(40),
          inicio DATETIME NULL, fim DATETIME NULL, criado_em DATETIME DEFAULT CURRENT_TIMESTAMP,
          INDEX(usuario_id), FOREIGN KEY (usuario_id) REFERENCES usuarios(id) ON DELETE CASCADE)""")
        for ddl in ("ALTER TABLE assinaturas ADD COLUMN pagador VARCHAR(120) NULL",
                    "ALTER TABLE assinaturas ADD COLUMN avisou_em DATETIME NULL"):
            try: q.execute(ddl)
            except Exception: pass  # coluna já existe

def hs(pw, salt=None):
    salt = salt or secrets.token_hex(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), bytes.fromhex(salt), 200_000).hex()
    return f"{salt}${h}"

def check(pw, stored):
    return hmac.compare_digest(hs(pw, stored.split("$")[0]), stored)

def token(uid):
    return jwt.encode({"sub": str(uid), "exp": int(time.time()) + 30 * 86400}, SECRET, "HS256")

def auth(authorization: str = Header("")):
    try:
        return int(jwt.decode(authorization.removeprefix("Bearer "), SECRET, algorithms=["HS256"])["sub"])
    except Exception:
        raise HTTPException(401, "Sessão expirada. Entre novamente.")

EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
def valida(email, senha=None):
    if not EMAIL.match(email) or len(email) > 190:
        raise HTTPException(400, "E-mail inválido.")
    if senha is not None and len(senha) < 8:
        raise HTTPException(400, "A senha precisa ter pelo menos 8 caracteres.")

class Cad(BaseModel): nome: str; email: str; senha: str
class Log(BaseModel): email: str; senha: str
class Esq(BaseModel): email: str
class Red(BaseModel): token: str; senha: str
class Est(BaseModel): dados: dict

@app.post("/api/cadastro")
def cadastro(d: Cad):
    email = d.email.strip().lower(); valida(email, d.senha)
    nome = d.nome.strip()[:120]
    if not nome: raise HTTPException(400, "Informe seu nome.")
    with db() as q:
        q.execute("SELECT id FROM usuarios WHERE email=%s", (email,))
        if q.fetchone(): raise HTTPException(400, "Este e-mail já tem cadastro. Use Entrar.")
        q.execute("INSERT INTO usuarios(nome,email,senha) VALUES(%s,%s,%s)", (nome, email, hs(d.senha)))
        return {"token": token(q.lastrowid)}

@app.post("/api/login")
def login(d: Log):
    with db() as q:
        q.execute("SELECT id,senha FROM usuarios WHERE email=%s", (d.email.strip().lower(),))
        u = q.fetchone()
    if not u or not check(d.senha, u["senha"]):
        raise HTTPException(401, "E-mail ou senha incorretos.")
    return {"token": token(u["id"])}

def envia(para, link):
    host = os.environ.get("SMTP_HOST")
    if not host:
        print("LINK DE REDEFINIÇÃO (SMTP não configurado):", para, link, flush=True); return
    m = EmailMessage()
    m["Subject"] = "Redefinir sua senha"
    m["From"] = os.environ.get("SMTP_FROM", os.environ.get("SMTP_USER", ""))
    m["To"] = para
    m.set_content(f"Para criar uma nova senha, abra o link (vale por 1 hora):\n{link}\n\nSe não foi você, ignore este e-mail.")
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", 587)), timeout=15) as s:
        s.starttls(); s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"]); s.send_message(m)

@app.post("/api/esqueci")
def esqueci(d: Esq):
    email = d.email.strip().lower()
    with db() as q:
        q.execute("SELECT id FROM usuarios WHERE email=%s", (email,))
        u = q.fetchone()
        if u:
            t = secrets.token_urlsafe(32)
            q.execute("INSERT INTO resets(usuario_id,token_hash,expira) VALUES(%s,%s,DATE_ADD(NOW(),INTERVAL 1 HOUR))",
                      (u["id"], hashlib.sha256(t.encode()).hexdigest()))
            try: envia(email, f"{APP_URL}/?reset={t}")
            except Exception as e: print("Falha ao enviar e-mail:", e, flush=True)
    return {"ok": True}

@app.post("/api/redefinir")
def redefinir(d: Red):
    valida("a@b.co", d.senha)
    h = hashlib.sha256(d.token.encode()).hexdigest()
    with db() as q:
        q.execute("SELECT id,usuario_id FROM resets WHERE token_hash=%s AND usado=0 AND expira>NOW()", (h,))
        r = q.fetchone()
        if not r: raise HTTPException(400, "Link inválido ou expirado. Peça um novo.")
        q.execute("UPDATE usuarios SET senha=%s WHERE id=%s", (hs(d.senha), r["usuario_id"]))
        q.execute("UPDATE resets SET usado=1 WHERE usuario_id=%s", (r["usuario_id"],))
    return {"ok": True}

@app.get("/api/eu")
def eu(authorization: str = Header("")):
    uid = auth(authorization)
    with db() as q:
        q.execute("SELECT nome,email FROM usuarios WHERE id=%s", (uid,))
        u = q.fetchone()
    if not u: raise HTTPException(401, "Sessão expirada. Entre novamente.")
    return {**u, "admin": u["email"].lower() in ADMINS}

@app.get("/api/estado")
def get_estado(authorization: str = Header("")):
    uid = auth(authorization)
    with db() as q:
        q.execute("SELECT dados FROM estados WHERE usuario_id=%s", (uid,))
        r = q.fetchone()
    return {"dados": json.loads(r["dados"]) if r else {}}

@app.put("/api/estado")
def put_estado(d: Est, authorization: str = Header("")):
    uid = auth(authorization)
    txt = json.dumps(d.dados, ensure_ascii=False)
    if len(txt) > 2_000_000: raise HTTPException(400, "Dados grandes demais.")
    with db() as q:
        q.execute("INSERT INTO estados(usuario_id,dados) VALUES(%s,%s) ON DUPLICATE KEY UPDATE dados=VALUES(dados)", (uid, txt))
    return {"ok": True}


# ---------- Planos e pagamento (Mercado Pago) ----------
PLANOS = {  # id: (nome, preço em R$, dias de acesso; None = vitalício)
    "mensal": ("Mensal", 29.90, 30),
    "semestral": ("Semestral", 149.90, 180),
    "anual": ("Anual", 249.90, 365),
    "vitalicio": ("Vitalício", 497.00, None),
}
MP = "https://api.mercadopago.com"
def mph(): return {"Authorization": "Bearer " + os.environ["MP_ACCESS_TOKEN"]}

def status(q, uid):
    q.execute("""SELECT plano, fim FROM assinaturas WHERE usuario_id=%s AND status='aprovado'
                 AND (fim IS NULL OR fim>UTC_TIMESTAMP()) ORDER BY fim IS NULL DESC, fim DESC LIMIT 1""", (uid,))
    r = q.fetchone()
    return {"ativa": bool(r), "plano": r and r["plano"], "fim": r and (r["fim"].isoformat() if r["fim"] else None)}

@app.get("/api/planos")
def planos():
    return [{"id": k, "nome": v[0], "preco": v[1], "dias": v[2]} for k, v in PLANOS.items()]

@app.get("/api/assinatura")
def assinatura(authorization: str = Header("")):
    uid = auth(authorization)
    with db() as q: return status(q, uid)

class Chk(BaseModel): plano: str

@app.post("/api/checkout")
def checkout(d: Chk, authorization: str = Header("")):
    uid = auth(authorization)
    if d.plano not in PLANOS: raise HTTPException(400, "Plano inválido.")
    nome, preco, _ = PLANOS[d.plano]
    with db() as q:
        q.execute("SELECT email FROM usuarios WHERE id=%s", (uid,)); email = q.fetchone()["email"]
        q.execute("INSERT INTO assinaturas(usuario_id,plano,valor,status) VALUES(%s,%s,%s,'pendente')", (uid, d.plano, preco))
        aid = q.lastrowid
    body = {"items": [{"title": f"Simulados - plano {nome}", "quantity": 1, "unit_price": preco, "currency_id": "BRL"}],
            "external_reference": str(aid), "payer": {"email": email},
            "back_urls": {k: f"{APP_URL}/?pagamento={k}" for k in ("success", "failure", "pending")},
            "auto_return": "approved", "notification_url": f"{APP_URL}/api/webhook/mp"}
    r = requests.post(MP + "/checkout/preferences", json=body, headers=mph(), timeout=20)
    if r.status_code >= 300:
        print("Erro Mercado Pago:", r.status_code, r.text, flush=True)
        raise HTTPException(502, "Não foi possível abrir o pagamento. Tente de novo em instantes.")
    return {"url": r.json()["init_point"]}

# ---------- Pix manual (chave do seu banco) + painel do administrador ----------
# PAGAMENTO=pix (padrão) usa este modo; PAGAMENTO=mp volta ao Mercado Pago (código mais abaixo).
MODO = "mp" if os.environ.get("PAGAMENTO", "pix").strip().lower() in ("mp", "mercadopago") else "pix"
ADMINS = {e.strip().lower() for e in os.environ.get("ADMIN_EMAILS", "").split(",") if e.strip()}

@app.get("/api/pagamento-modo")
def pagamento_modo():
    return {"modo": MODO, "public_key": os.environ.get("MP_PUBLIC_KEY", "")}

def _tlv(i, v): return f"{i}{len(v):02d}{v}"
def _crc16(s):
    c = 0xFFFF
    for b in s.encode():
        c ^= b << 8
        for _ in range(8):
            c = ((c << 1) ^ 0x1021) & 0xFFFF if c & 0x8000 else (c << 1) & 0xFFFF
    return f"{c:04X}"
def _ascii(s, n):
    return (unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().upper().strip()[:n]) or "NA"

def pix_payload(chave, nome, cidade, valor, ref):
    """Código 'copia e cola' do Pix (BR Code estático) com valor fixo."""
    gui = _tlv("00", "br.gov.bcb.pix") + _tlv("01", chave)
    p = (_tlv("00", "01") + _tlv("26", gui) + _tlv("52", "0000") + _tlv("53", "986") + _tlv("54", f"{valor:.2f}")
         + _tlv("58", "BR") + _tlv("59", _ascii(nome, 25)) + _tlv("60", _ascii(cidade, 15))
         + _tlv("62", _tlv("05", re.sub(r"[^A-Za-z0-9]", "", ref)[:25] or "***")))
    p += "6304"
    return p + _crc16(p)

def qr_uri(txt):
    try:
        import segno  # opcional: pip install segno
        return segno.make(txt, error="m", micro=False).svg_data_uri(scale=6, border=2)
    except Exception as e:
        print("QR Code indisponível (adicione 'segno' ao requirements.txt):", e, flush=True)
        return None

def manda(para, assunto, texto):
    host = os.environ.get("SMTP_HOST")
    if not host:
        print("E-MAIL (SMTP não configurado):", para, assunto, texto, flush=True); return
    m = EmailMessage()
    m["Subject"] = assunto
    m["From"] = os.environ.get("SMTP_FROM", os.environ.get("SMTP_USER", ""))
    m["To"] = para
    m.set_content(texto)
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", 587)), timeout=15) as s:
        s.starttls(); s.login(os.environ["SMTP_USER"], os.environ["SMTP_PASS"]); s.send_message(m)

class PixCriar(BaseModel): plano: str
class PixAvisar(BaseModel): id: int; pagador: str = ""
class AdmDec(BaseModel): id: int

@app.post("/api/pix/criar")
def pix_criar(d: PixCriar, authorization: str = Header("")):
    uid = auth(authorization)
    if d.plano not in PLANOS: raise HTTPException(400, "Plano inválido.")
    chave = os.environ.get("PIX_CHAVE", "").strip()
    if not chave: raise HTTPException(503, "O pagamento por Pix ainda não foi configurado. Tente mais tarde.")
    nome, preco, _ = PLANOS[d.plano]
    with db() as q:  # reaproveita o pedido recente do mesmo plano, para não gerar lixo
        q.execute("""SELECT id FROM assinaturas WHERE usuario_id=%s AND plano=%s AND status='pendente'
                     AND criado_em>DATE_SUB(NOW(),INTERVAL 3 DAY) ORDER BY id DESC LIMIT 1""", (uid, d.plano))
        r = q.fetchone()
        if r: aid = r["id"]
        else:
            q.execute("INSERT INTO assinaturas(usuario_id,plano,valor,status) VALUES(%s,%s,%s,'pendente')", (uid, d.plano, preco))
            aid = q.lastrowid
    titular = os.environ.get("PIX_NOME", "Simulados")
    payload = pix_payload(chave, titular, os.environ.get("PIX_CIDADE", "SAO PAULO"), preco, f"SIM{aid}")
    return {"id": aid, "valor": preco, "payload": payload, "qr": qr_uri(payload), "titular": titular}

@app.post("/api/pix/avisar")
def pix_avisar(d: PixAvisar, authorization: str = Header("")):
    uid = auth(authorization)
    with db() as q:
        q.execute("UPDATE assinaturas SET pagador=%s, avisou_em=UTC_TIMESTAMP() WHERE id=%s AND usuario_id=%s AND status='pendente'",
                  (d.pagador.strip()[:120] or None, d.id, uid))
        if not q.rowcount: raise HTTPException(400, "Pedido não encontrado. Gere o Pix de novo.")
        q.execute("""SELECT a.plano,a.valor,u.nome,u.email FROM assinaturas a JOIN usuarios u ON u.id=a.usuario_id
                     WHERE a.id=%s""", (d.id,))
        a = q.fetchone()
    for adm in ADMINS:  # avisa o administrador por e-mail (se o SMTP estiver configurado)
        try:
            manda(adm, "Novo Pix para conferir",
                  f"{a['nome']} ({a['email']}) diz que pagou R$ {float(a['valor']):.2f} do plano {a['plano']}"
                  f"{' — nome no Pix: ' + d.pagador.strip() if d.pagador.strip() else ''}.\n\nConfira no app do banco e aprove em {APP_URL}/app.html (menu Pagamentos).")
        except Exception as e: print("Falha ao avisar administrador:", e, flush=True)
    return {"ok": True}

def admin_uid(authorization):
    uid = auth(authorization)
    with db() as q:
        q.execute("SELECT email FROM usuarios WHERE id=%s", (uid,)); u = q.fetchone()
    if not u or u["email"].lower() not in ADMINS: raise HTTPException(403, "Acesso restrito.")
    return uid

@app.get("/api/admin/pendentes")
def adm_pendentes(todos: int = 0, authorization: str = Header("")):
    admin_uid(authorization)
    with db() as q:
        q.execute("""SELECT a.id,a.plano,a.valor,a.pagador,a.avisou_em,u.nome,u.email
                     FROM assinaturas a JOIN usuarios u ON u.id=a.usuario_id
                     WHERE a.status='pendente' """ + ("" if todos else "AND a.avisou_em IS NOT NULL ") +
                  """ORDER BY a.avisou_em IS NULL, a.avisou_em DESC, a.id DESC LIMIT 200""")
        rows = q.fetchall()
    return [{**r, "valor": float(r["valor"]), "avisou_em": r["avisou_em"].isoformat() if r["avisou_em"] else None} for r in rows]

@app.post("/api/admin/aprovar")
def adm_aprovar(d: AdmDec, authorization: str = Header("")):
    admin_uid(authorization)
    with db() as q:
        q.execute("SELECT valor FROM assinaturas WHERE id=%s AND status='pendente'", (d.id,)); r = q.fetchone()
    if not r: raise HTTPException(400, "Pedido não está mais pendente.")
    libera(d.id, "pix-manual", float(r["valor"]))
    return {"ok": True}

@app.post("/api/admin/recusar")
def adm_recusar(d: AdmDec, authorization: str = Header("")):
    admin_uid(authorization)
    with db() as q: q.execute("UPDATE assinaturas SET status='recusado' WHERE id=%s AND status='pendente'", (d.id,))
    return {"ok": True}

# ---------- Mercado Pago dentro do site (Payment Brick: cartão, Pix e boleto) ----------
@app.get("/api/mp-config")
def mp_config():
    # Se MP_PUBLIC_KEY não estiver definida, o site cai no checkout hospedado (/api/checkout).
    return {"public_key": os.environ.get("MP_PUBLIC_KEY", "")}

class Pagar(BaseModel): plano: str; metodo: str = ""; dados: dict

@app.post("/api/pagar")
def pagar(d: Pagar, authorization: str = Header("")):
    uid = auth(authorization)
    if d.plano not in PLANOS: raise HTTPException(400, "Plano inválido.")
    nome, preco, _ = PLANOS[d.plano]  # o valor vem sempre do servidor, nunca do navegador
    with db() as q:
        q.execute("SELECT email FROM usuarios WHERE id=%s", (uid,)); email = q.fetchone()["email"]
        q.execute("INSERT INTO assinaturas(usuario_id,plano,valor,status) VALUES(%s,%s,%s,'pendente')", (uid, d.plano, preco))
        aid = q.lastrowid
    f = d.dados or {}
    body = {k: f[k] for k in ("token", "issuer_id", "payment_method_id", "installments") if f.get(k) not in (None, "")}
    if not body.get("payment_method_id"): raise HTTPException(400, "Escolha uma forma de pagamento.")
    payer = f.get("payer") if isinstance(f.get("payer"), dict) else {}
    payer.setdefault("email", email)
    body.update({"transaction_amount": preco, "description": f"Simulados - plano {nome}", "payer": payer,
                 "external_reference": str(aid), "notification_url": f"{APP_URL}/api/webhook/mp"})
    h = {**mph(), "X-Idempotency-Key": f"assinatura-{aid}"}
    r = requests.post(MP + "/v1/payments", json=body, headers=h, timeout=30)
    try: j = r.json()
    except Exception: j = {}
    if r.status_code >= 300:
        print("Erro Mercado Pago (pagar):", r.status_code, r.text, flush=True)
        with db() as q: q.execute("UPDATE assinaturas SET status='recusado' WHERE id=%s AND status='pendente'", (aid,))
        raise HTTPException(400, "Não foi possível processar o pagamento. Confira os dados e tente de novo.")
    st, pid = j.get("status"), str(j.get("id"))
    with db() as q: q.execute("UPDATE assinaturas SET mp_payment_id=%s WHERE id=%s", (pid, aid))
    if st == "approved":  # cartão aprovado na hora; o webhook que chegar depois é ignorado (já não está pendente)
        libera(aid, pid, float(j.get("transaction_amount") or preco))
    out = {"status": st}
    if st == "rejected":
        with db() as q: q.execute("UPDATE assinaturas SET status='recusado' WHERE id=%s AND status='pendente'", (aid,))
        out["mensagem"] = "Pagamento recusado. Confira os dados ou tente outro cartão."
    td = (j.get("point_of_interaction") or {}).get("transaction_data") or {}
    if td.get("qr_code"):
        out["pix"] = {"qr_code": td["qr_code"], "qr_code_base64": td.get("qr_code_base64")}
    url = (j.get("transaction_details") or {}).get("external_resource_url")
    if url: out["boleto_url"] = url
    return out

def libera(aid, pid, valor):
    with db() as q:
        q.execute("SELECT usuario_id,plano,valor FROM assinaturas WHERE id=%s AND status='pendente'", (aid,))
        a = q.fetchone()
        if not a or valor + 0.01 < float(a["valor"]): return
        dias = PLANOS[a["plano"]][2]
        fim = None
        if dias is not None:  # renovação soma ao tempo que ainda resta
            q.execute("SELECT MAX(fim) m FROM assinaturas WHERE usuario_id=%s AND status='aprovado' AND fim>UTC_TIMESTAMP()", (a["usuario_id"],))
            fim = max(datetime.utcnow(), q.fetchone()["m"] or datetime.utcnow()) + timedelta(days=dias)
        q.execute("UPDATE assinaturas SET status='aprovado',mp_payment_id=%s,inicio=UTC_TIMESTAMP(),fim=%s WHERE id=%s", (pid, fim, aid))

@app.post("/api/webhook/mp")
async def webhook(req: Request):
    try: j = await req.json()
    except Exception: j = {}
    qp = req.query_params
    tipo = qp.get("type") or qp.get("topic") or j.get("type")
    pid = qp.get("data.id") or qp.get("id") or (j.get("data") or {}).get("id")
    if tipo != "payment" or not pid: return {"ok": True}
    try:  # confirma direto no Mercado Pago: não confia no corpo recebido
        p = requests.get(f"{MP}/v1/payments/{pid}", headers=mph(), timeout=20).json()
        if p.get("status") == "approved":
            libera(int(p["external_reference"]), str(pid), float(p["transaction_amount"]))
    except Exception as e:
        print("Webhook:", e, flush=True)
    return {"ok": True}

@app.get("/api/conteudo")
def conteudo(authorization: str = Header("")):
    uid = auth(authorization)
    with db() as q:
        if not status(q, uid)["ativa"]: raise HTTPException(403, "Conteúdo exclusivo para assinantes.")
    txt = "\n".join(open(os.path.join("conteudo", f), encoding="utf-8").read() for f in ("provas-extra.js", "provas-novas.js"))
    return Response(txt, media_type="application/javascript")

app.mount("/", StaticFiles(directory="static", html=True), name="site")