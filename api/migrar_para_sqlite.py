"""
Script de migração dos JSONs (api/dados/*.json) para SQLite (api/dados/gradus.db).
Pode ser executado novamente sempre que quiser recriar o banco a partir dos JSONs.
"""
import json
import os
import sqlite3

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DADOS_DIR = os.path.join(BASE_DIR, "dados")
DB_PATH = os.path.join(DADOS_DIR, "gradus.db")


def criar_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        PRAGMA foreign_keys = OFF;

        DROP TABLE IF EXISTS materia_requisitos;
        DROP TABLE IF EXISTS materias;
        DROP TABLE IF EXISTS grupo_optativa_opcoes;
        DROP TABLE IF EXISTS grupos_optativas;
        DROP TABLE IF EXISTS curriculo_obrigatorias;
        DROP TABLE IF EXISTS curriculo_grupos;
        DROP TABLE IF EXISTS formacao_enfases;
        DROP TABLE IF EXISTS formacoes;
        DROP TABLE IF EXISTS dominios;

        CREATE TABLE materias (
            codigo TEXT PRIMARY KEY,
            nome TEXT NOT NULL,
            creditos INTEGER NOT NULL,
            min_cred INTEGER NOT NULL DEFAULT 0,
            ativa INTEGER NOT NULL DEFAULT 1
        );

        CREATE TABLE materia_requisitos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            materia_codigo TEXT NOT NULL,
            tipo TEXT NOT NULL CHECK (tipo IN ('prereq', 'correq')),
            grupo_idx INTEGER NOT NULL,
            req_codigo TEXT NOT NULL,
            FOREIGN KEY (materia_codigo) REFERENCES materias(codigo) ON DELETE CASCADE
        );

        CREATE INDEX idx_mat_req_materia ON materia_requisitos (materia_codigo, tipo, grupo_idx);

        CREATE TABLE grupos_optativas (
            codigo TEXT PRIMARY KEY,
            nome TEXT
        );

        CREATE TABLE grupo_optativa_opcoes (
            grupo_codigo TEXT NOT NULL,
            materia_codigo TEXT NOT NULL,
            ordem INTEGER NOT NULL DEFAULT 0,
            PRIMARY KEY (grupo_codigo, materia_codigo),
            FOREIGN KEY (grupo_codigo) REFERENCES grupos_optativas(codigo) ON DELETE CASCADE
        );

        CREATE TABLE formacoes (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT UNIQUE NOT NULL
        );

        CREATE TABLE formacao_enfases (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            formacao_id INTEGER NOT NULL,
            nome TEXT NOT NULL,
            UNIQUE (formacao_id, nome),
            FOREIGN KEY (formacao_id) REFERENCES formacoes(id) ON DELETE CASCADE
        );

        CREATE TABLE dominios (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            nome TEXT UNIQUE NOT NULL
        );

        CREATE TABLE curriculo_obrigatorias (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            escopo_tipo TEXT NOT NULL CHECK (escopo_tipo IN ('formacao', 'enfase', 'dominio')),
            escopo_nome TEXT NOT NULL,
            formacao_nome TEXT NOT NULL DEFAULT '',
            materia_codigo TEXT NOT NULL,
            ordem INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX idx_curr_obrig_escopo ON curriculo_obrigatorias (escopo_tipo, formacao_nome, escopo_nome);

        CREATE TABLE curriculo_grupos (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            escopo_tipo TEXT NOT NULL CHECK (escopo_tipo IN ('formacao', 'enfase', 'dominio')),
            escopo_nome TEXT NOT NULL,
            formacao_nome TEXT NOT NULL DEFAULT '',
            categoria TEXT NOT NULL CHECK (categoria IN ('optativas', 'eletivas')),
            grupo_codigo TEXT NOT NULL,
            creditos_necessarios INTEGER NOT NULL,
            ordem INTEGER NOT NULL DEFAULT 0
        );

        CREATE INDEX idx_curr_grupos_escopo ON curriculo_grupos (escopo_tipo, formacao_nome, escopo_nome);
        """
    )


def carregar_json(nome_arquivo: str):
    caminho = os.path.join(DADOS_DIR, nome_arquivo)
    with open(caminho, "r", encoding="utf-8") as f:
        return json.load(f)


def migrar() -> None:
    materias = carregar_json("materias.json")
    optativas = carregar_json("optativas.json")
    formacoes = carregar_json("formacoes.json")
    dominios = carregar_json("dominios.json")

    if os.path.exists(DB_PATH):
        os.remove(DB_PATH)

    conn = sqlite3.connect(DB_PATH)
    try:
        criar_schema(conn)

        with conn:
            # 1. Matérias e requisitos (deduplicado mantendo a última ocorrência, igual ao dict comprehension original)
            materias_unicas = {m["codigo"]: m for m in materias}
            for codigo, mat in materias_unicas.items():
                conn.execute(
                    "INSERT INTO materias (codigo, nome, creditos, min_cred) VALUES (?, ?, ?, ?)",
                    (codigo, mat["nome"], int(mat.get("creditos", 0)), int(mat.get("min-cred", 0))),
                )

                for tipo_json, tipo_db in (("prereqs", "prereq"), ("correq", "correq")):
                    grupos = mat.get(tipo_json) or [[]]
                    for grupo_idx, grupo in enumerate(grupos):
                        for req_codigo in grupo:
                            if req_codigo:
                                conn.execute(
                                    """
                                    INSERT INTO materia_requisitos (materia_codigo, tipo, grupo_idx, req_codigo)
                                    VALUES (?, ?, ?, ?)
                                    """,
                                    (codigo, tipo_db, grupo_idx, req_codigo),
                                )

            # 2. Grupos de optativas e opções
            for grupo_cod, grupo_info in optativas.items():
                conn.execute(
                    "INSERT INTO grupos_optativas (codigo, nome) VALUES (?, ?)",
                    (grupo_cod, grupo_info.get("nome")),
                )
                for ordem, mat_cod in enumerate(grupo_info.get("Opções", [])):
                    conn.execute(
                        "INSERT OR IGNORE INTO grupo_optativa_opcoes (grupo_codigo, materia_codigo, ordem) VALUES (?, ?, ?)",
                        (grupo_cod, mat_cod, ordem),
                    )

            # 3. Formações e Ênfases
            for form_nome, form_info in formacoes.items():
                cur = conn.execute("INSERT INTO formacoes (nome) VALUES (?)", (form_nome,))
                form_id = cur.lastrowid

                for ordem, mat_cod in enumerate(form_info.get("obrigatórias", [])):
                    conn.execute(
                        """
                        INSERT INTO curriculo_obrigatorias (escopo_tipo, escopo_nome, formacao_nome, materia_codigo, ordem)
                        VALUES ('formacao', ?, ?, ?, ?)
                        """,
                        (form_nome, form_nome, mat_cod, ordem),
                    )

                for categoria in ("optativas", "eletivas"):
                    for ordem, item in enumerate(form_info.get(categoria, [])):
                        conn.execute(
                            """
                            INSERT INTO curriculo_grupos (escopo_tipo, escopo_nome, formacao_nome, categoria, grupo_codigo, creditos_necessarios, ordem)
                            VALUES ('formacao', ?, ?, ?, ?, ?, ?)
                            """,
                            (form_nome, form_nome, categoria, item[0], int(item[1]), ordem),
                        )

                for enf_nome, enf_info in form_info.get("enfase", {}).items():
                    conn.execute(
                        "INSERT INTO formacao_enfases (formacao_id, nome) VALUES (?, ?)",
                        (form_id, enf_nome),
                    )
                    for ordem, mat_cod in enumerate(enf_info.get("obrigatórias", [])):
                        conn.execute(
                            """
                            INSERT INTO curriculo_obrigatorias (escopo_tipo, escopo_nome, formacao_nome, materia_codigo, ordem)
                            VALUES ('enfase', ?, ?, ?, ?)
                            """,
                            (enf_nome, form_nome, mat_cod, ordem),
                        )
                    for categoria in ("optativas", "eletivas"):
                        for ordem, item in enumerate(enf_info.get(categoria, [])):
                            conn.execute(
                                """
                                INSERT INTO curriculo_grupos (escopo_tipo, escopo_nome, formacao_nome, categoria, grupo_codigo, creditos_necessarios, ordem)
                                VALUES ('enfase', ?, ?, ?, ?, ?, ?)
                                """,
                                (enf_nome, form_nome, categoria, item[0], int(item[1]), ordem),
                            )

            # 4. Domínios adicionais
            for dom_nome, dom_info in dominios.items():
                conn.execute("INSERT INTO dominios (nome) VALUES (?)", (dom_nome,))
                for ordem, mat_cod in enumerate(dom_info.get("obrigatórias", [])):
                    conn.execute(
                        """
                        INSERT INTO curriculo_obrigatorias (escopo_tipo, escopo_nome, formacao_nome, materia_codigo, ordem)
                        VALUES ('dominio', ?, '', ?, ?)
                        """,
                        (dom_nome, mat_cod, ordem),
                    )
                for categoria in ("optativas", "eletivas"):
                    for ordem, item in enumerate(dom_info.get(categoria, [])):
                        conn.execute(
                            """
                            INSERT INTO curriculo_grupos (escopo_tipo, escopo_nome, formacao_nome, categoria, grupo_codigo, creditos_necessarios, ordem)
                            VALUES ('dominio', ?, '', ?, ?, ?, ?)
                            """,
                            (dom_nome, categoria, item[0], int(item[1]), ordem),
                        )

        print(
            f"Migração concluída em {DB_PATH}: "
            f"{len(materias)} matérias, {len(optativas)} grupos de optativas, "
            f"{len(formacoes)} formações, {len(dominios)} domínios."
        )
    finally:
        conn.close()


if __name__ == "__main__":
    migrar()
