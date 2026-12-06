"""
Operações administrativas (leitura e escrita) no banco SQLite api/dados/gradus.db.
"""
import os
import sqlite3
import tempfile
from .dados import DB_PATH
from . import sincronizar_curriculo as sinc


def banco_gravavel() -> bool:
    """Verifica se o ambiente permite escrita no gradus.db (local = True, Vercel = False)."""
    if os.environ.get("VERCEL"):
        return False
    pasta = os.path.dirname(DB_PATH)
    try:
        return os.access(DB_PATH if os.path.exists(DB_PATH) else pasta, os.W_OK)
    except Exception:
        return False


def _conectar() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH)
    cols = [r[1] for r in conn.execute("PRAGMA table_info(materias)").fetchall()]
    if "ativa" not in cols:
        conn.execute("ALTER TABLE materias ADD COLUMN ativa INTEGER NOT NULL DEFAULT 1")
        conn.commit()
    return conn


def salvar_materia(payload: dict) -> dict:
    codigo = (payload.get("codigo") or "").strip().upper()
    nome = (payload.get("nome") or "").strip()
    if not codigo or not nome:
        raise ValueError("Código e nome são obrigatórios.")

    creditos = int(payload.get("creditos") or 0)
    min_cred = int(payload.get("min-cred") or payload.get("min_cred") or 0)
    ativa = 1 if payload.get("ativa", True) else 0
    prereqs = payload.get("prereqs") or [[]]
    correqs = payload.get("correq") or [[]]

    conn = _conectar()
    try:
        with conn:
            conn.execute(
                """
                INSERT INTO materias (codigo, nome, creditos, min_cred, ativa)
                VALUES (?, ?, ?, ?, ?)
                ON CONFLICT(codigo) DO UPDATE SET
                    nome = excluded.nome,
                    creditos = excluded.creditos,
                    min_cred = excluded.min_cred,
                    ativa = excluded.ativa
                """,
                (codigo, nome, creditos, min_cred, ativa),
            )
            conn.execute("DELETE FROM materia_requisitos WHERE materia_codigo = ?", (codigo,))
            for tipo_db, grupos in (("prereq", prereqs), ("correq", correqs)):
                for grupo_idx, grupo in enumerate(grupos):
                    for req_cod in grupo:
                        req_limpo = (req_cod or "").strip().upper()
                        if req_limpo:
                            conn.execute(
                                """
                                INSERT INTO materia_requisitos (materia_codigo, tipo, grupo_idx, req_codigo)
                                VALUES (?, ?, ?, ?)
                                """,
                                (codigo, tipo_db, grupo_idx, req_limpo),
                            )
        return {"ok": True, "codigo": codigo}
    finally:
        conn.close()


def definir_legada(codigo: str, ativa: bool) -> dict:
    cod = codigo.strip().upper()
    conn = _conectar()
    try:
        with conn:
            cur = conn.execute("UPDATE materias SET ativa = ? WHERE codigo = ?", (1 if ativa else 0, cod))
            if cur.rowcount == 0:
                raise ValueError(f"Matéria {cod} não encontrada.")
        return {"ok": True, "codigo": cod, "ativa": ativa}
    finally:
        conn.close()


def salvar_escopo(payload: dict) -> dict:
    """Cria ou atualiza uma Formação ou Domínio Adicional no SQLite."""
    tipo = (payload.get("tipo") or "").strip().lower()  # 'formacao' ou 'dominio'
    nome = (payload.get("nome") or "").strip()
    if tipo not in ("formacao", "dominio") or not nome:
        raise ValueError("Tipo ('formacao' ou 'dominio') e nome são obrigatórios.")

    obrigatorias = [c.strip().upper() for c in (payload.get("obrigatorias") or []) if c and c.strip()]
    optativas = payload.get("optativas") or []   # [[grupo, cred], ...]
    eletivas = payload.get("eletivas") or []     # [[grupo, cred], ...]

    conn = _conectar()
    try:
        with conn:
            if tipo == "formacao":
                conn.execute("INSERT OR IGNORE INTO formacoes (nome) VALUES (?)", (nome,))
                conn.execute(
                    "DELETE FROM curriculo_obrigatorias WHERE escopo_tipo = 'formacao' AND escopo_nome = ?",
                    (nome,),
                )
                conn.execute(
                    "DELETE FROM curriculo_grupos WHERE escopo_tipo = 'formacao' AND escopo_nome = ?",
                    (nome,),
                )
                form_nome = nome
            else:
                conn.execute("INSERT OR IGNORE INTO dominios (nome) VALUES (?)", (nome,))
                conn.execute(
                    "DELETE FROM curriculo_obrigatorias WHERE escopo_tipo = 'dominio' AND escopo_nome = ?",
                    (nome,),
                )
                conn.execute(
                    "DELETE FROM curriculo_grupos WHERE escopo_tipo = 'dominio' AND escopo_nome = ?",
                    (nome,),
                )
                form_nome = ""

            for ordem, mat_cod in enumerate(obrigatorias):
                conn.execute(
                    """
                    INSERT INTO curriculo_obrigatorias (escopo_tipo, escopo_nome, formacao_nome, materia_codigo, ordem)
                    VALUES (?, ?, ?, ?, ?)
                    """,
                    (tipo, nome, form_nome, mat_cod, ordem),
                )

            for cat, lista in (("optativas", optativas), ("eletivas", eletivas)):
                for ordem, item in enumerate(lista):
                    if isinstance(item, (list, tuple)) and len(item) >= 2:
                        g_cod = str(item[0]).strip().upper()
                        cred = int(item[1])
                        if g_cod:
                            conn.execute(
                                """
                                INSERT INTO curriculo_grupos (escopo_tipo, escopo_nome, formacao_nome, categoria, grupo_codigo, creditos_necessarios, ordem)
                                VALUES (?, ?, ?, ?, ?, ?, ?)
                                """,
                                (tipo, nome, form_nome, cat, g_cod, cred, ordem),
                            )
        return {"ok": True, "tipo": tipo, "nome": nome}
    finally:
        conn.close()


def importar_curriculo_para_sqlite(nome_formacao: str, texto_curriculo: str) -> dict:
    """Roda o pipeline da PUC-Rio sobre o texto colado e grava a formação/matérias no SQLite."""
    nome = (nome_formacao or "").strip()
    if not nome or not texto_curriculo.strip():
        raise ValueError("Nome da formação e texto do currículo são obrigatórios.")

    with tempfile.NamedTemporaryFile("w", encoding="utf-8", suffix=".txt", delete=False) as tmp:
        tmp.write(texto_curriculo)
        tmp_path = tmp.name

    try:
        resultado = sinc.executar_pipeline(caminho_txt=tmp_path, salvar_json="")
    finally:
        if os.path.exists(tmp_path):
            os.remove(tmp_path)

    if resultado["resumo"]["total_catalogo_permitido"] == 0:
        raise ValueError(
            "Nenhuma matéria foi reconhecida no texto colado. "
            "Verifique se o texto contém os códigos (ex: ENG4010), nomes e créditos copiados da grade."
        )

    materias_dict = resultado["materias"]
    optativas_grupos = resultado["optativas_grupos"]

    obrigatorias_cods = [c for c, m in materias_dict.items() if m["origem"] == "obrigatoria"]
    grupos_opt = []
    grupos_ele = []
    for g_cod, g_info in optativas_grupos.items():
        par = [g_cod, int(g_info.get("creditos") or 0)]
        if g_cod.startswith(("ELL", "ELO", "ACP")):
            grupos_ele.append(par)
        else:
            grupos_opt.append(par)

    conn = _conectar()
    try:
        with conn:
            for cod, m in materias_dict.items():
                conn.execute(
                    """
                    INSERT INTO materias (codigo, nome, creditos, min_cred, ativa)
                    VALUES (?, ?, ?, 0, 1)
                    ON CONFLICT(codigo) DO UPDATE SET
                        nome = excluded.nome,
                        creditos = excluded.creditos,
                        ativa = 1
                    """,
                    (cod, m["nome"], int(m["creditos"] or 0)),
                )
                conn.execute("DELETE FROM materia_requisitos WHERE materia_codigo = ?", (cod,))
                for tipo_db, chave in (("prereq", "prereqs_filtrados"), ("correq", "correqs_filtrados")):
                    for grupo_idx, grupo in enumerate(m.get(chave) or [[]]):
                        for req_cod in grupo:
                            if req_cod:
                                conn.execute(
                                    """
                                    INSERT INTO materia_requisitos (materia_codigo, tipo, grupo_idx, req_codigo)
                                    VALUES (?, ?, ?, ?)
                                    """,
                                    (cod, tipo_db, grupo_idx, req_cod),
                                )

            for g_cod, g_info in optativas_grupos.items():
                conn.execute(
                    """
                    INSERT INTO grupos_optativas (codigo, nome) VALUES (?, ?)
                    ON CONFLICT(codigo) DO UPDATE SET nome = excluded.nome
                    """,
                    (g_cod, g_info.get("nome")),
                )
                opcoes = g_info.get("opcoes_validas") or []
                if opcoes:
                    conn.execute("DELETE FROM grupo_optativa_opcoes WHERE grupo_codigo = ?", (g_cod,))
                    for ordem, op_cod in enumerate(opcoes):
                        conn.execute(
                            "INSERT OR IGNORE INTO grupo_optativa_opcoes (grupo_codigo, materia_codigo, ordem) VALUES (?, ?, ?)",
                            (g_cod, op_cod, ordem),
                        )

        salvar_escopo(
            {
                "tipo": "formacao",
                "nome": nome,
                "obrigatorias": obrigatorias_cods,
                "optativas": grupos_opt,
                "eletivas": grupos_ele,
            }
        )
        return {"ok": True, "resumo": resultado["resumo"], "nome": nome}
    finally:
        conn.close()
