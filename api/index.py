from flask import Flask, request, jsonify
from flask_cors import CORS
import os
import json
from . import dados 
from . import dados_admin
from . import sincronizar_curriculo

# --- Inicialização do Servidor ---
ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
app = Flask(__name__, static_folder=ROOT_DIR, static_url_path="")
# Permite que o frontend (JS) acesse o backend (Python)
CORS(app) 

@app.route("/")
def serve_index():
    return app.send_static_file("index.html")

# Carrega todos os dados do banco SQLite (com fallback para JSON) UMA VEZ quando o servidor inicia
print("Carregando dados do sistema...")
dados_form, dados_dom, dados_mat_map, dados_opt, DADOS_CARREGADOS = dados.carregar_dados()

if not DADOS_CARREGADOS:
    print("ERRO CRÍTICO: Servidor não pode iniciar sem a base de dados.")
    
# --- Endpoint 1: Processamento Principal ---
@app.route("/api/processar-estado", methods=['POST'])
def api_processar_estado():
    """
    Endpoint principal. Recebe a seleção do usuário E o estado atual do board,
    retorna todas as matérias obrigatórias, as escolhidas automaticamente,
    e os grupos que ainda precisam de escolha manual.
    """
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Erro no servidor, dados não carregados"}), 500
        
    data = request.json
    formacoes = data.get('formacoes', [])
    dominios = data.get('dominios', [])
    
    enfase_escolhida = data.get('enfase_escolhida', None)
    pre_selecionadas = data.get('pre_selecionadas', []) 

    print("API: /api/processar-estado chamado")
    
    obrigatorias_cods, optativas_cods, grupos_pendentes = dados.processar_selecao(
        formacoes, dominios, enfase_escolhida, pre_selecionadas,
        dados_form, dados_dom, dados_mat_map, dados_opt
    )

    obrigatorias_obj = [dados_mat_map[cod] for cod in obrigatorias_cods if cod in dados_mat_map]
    optativas_obj = [dados_mat_map[cod] for cod in optativas_cods if cod in dados_mat_map]

    return jsonify({
        "obrigatorias": obrigatorias_obj,
        "optativas_escolhidas": optativas_obj,
        "grupos_pendentes": grupos_pendentes 
    })

# --- Endpoint 2: Formulário de Optativas ---
@app.route('/api/get-opcoes-grupo', methods=['POST'])
def api_get_opcoes_grupo():
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Erro no servidor, dados não carregados"}), 500
        
    data = request.json
    codigo_grupo = data.get('codigo_grupo')
    materias_cursadas_set = set(data.get('materias_cursadas_set', [])) 

    if not codigo_grupo:
        return jsonify({"erro": "Nenhum codigo_grupo fornecido"}), 400

    opcoes_do_grupo = dados_opt.get(codigo_grupo, {}).get("Opções", [])
    opcoes_validas = []

    for materia_cod in opcoes_do_grupo:
        if materia_cod not in materias_cursadas_set:
            if materia_cod in dados_mat_map:
                opcoes_validas.append(dados_mat_map[materia_cod])
            else:
                pass
    
    opcoes_validas.sort(key=lambda m: m.get('nome', ''))
    
    return jsonify(opcoes_validas)

# --- Endpoint 3: Enviar dados de Formações ---
@app.route("/api/get-dados-formacoes", methods=['GET'])
def api_get_formacoes():
    """
    Envia a lista completa de formações e suas ênfases.
    """
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Erro no servidor, dados não carregados"}), 500
    
    return jsonify(dados_form)

# --- Endpoint 4: Enviar dados de Domínios ---
@app.route("/api/get-dados-dominios", methods=['GET'])
def api_get_dominios():
    return jsonify(dados_dom)

# --- Endpoint 5: Enviar TODAS as matérias (Para o Grafo) ---
@app.route("/api/get-todas-materias", methods=['GET'])
def api_get_todas_materias():
    """
    Retorna a lista completa de matérias carregadas no sistema.
    Usado para renderizar o grafo de dependências.
    """
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Dados não carregados"}), 500
    
    # dados_mat_map é um dicionário { 'COD': {Objeto} }
    # O frontend espera uma lista [ {Objeto}, {Objeto} ]
    lista_materias = list(dados_mat_map.values())
    
    return jsonify(lista_materias)

# --- Endpoint 6: Enviar dicionário de Optativas (Para validação de grupos no Frontend) ---
@app.route("/api/get-dados-optativas", methods=['GET'])
def api_get_dados_optativas():
    """
    Retorna o JSON completo de optativas para que o JS possa 
    resolver dependências de grupos (Ex: saber que INF1037 satisfaz INF0307).
    """
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Dados não carregados"}), 500
    
    return jsonify(dados_opt)

# --- Endpoint 7: Enviar dicionário de Materias (Para cards da grade horária) ---
@app.route('/api/get-dados-materias', methods=['GET'])
def get_materias():
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Dados não carregados"}), 500

    lista_materias = [
        {
            "codigo": m["codigo"],
            "nome": m["nome"],
            "creditos": m["creditos"],
            "min-cred": m.get("min-cred", 0),
            "ativa": m.get("ativa", True),
            "prereqs": m.get("prereqs", [[]]),
            "correq": m.get("correq", [[]]),
        }
        for m in dados_mat_map.values()
    ]
    return jsonify(lista_materias)


# =========================================================
# ROTAS DO MODO ADMIN (Leitura geral + Escrita no SQLite local)
# =========================================================

def _recarregar_cache_memoria():
    global dados_form, dados_dom, dados_mat_map, dados_opt, DADOS_CARREGADOS
    dados_form, dados_dom, dados_mat_map, dados_opt, DADOS_CARREGADOS = dados.carregar_dados()


def _exigir_gravacao():
    if not dados_admin.banco_gravavel():
        return jsonify({
            "erro": "Edição no SQLite disponível apenas rodando localmente no seu PC (no Vercel o disco é somente leitura)."
        }), 403
    return None


@app.route("/api/admin/status", methods=['GET'])
def api_admin_status():
    return jsonify({
        "gravavel": dados_admin.banco_gravavel(),
        "dados_carregados": DADOS_CARREGADOS,
    })


@app.route("/api/admin/resumo", methods=['GET'])
def api_admin_resumo():
    if not DADOS_CARREGADOS:
        return jsonify({"erro": "Dados não carregados"}), 500
    return jsonify({
        "gravavel": dados_admin.banco_gravavel(),
        "formacoes": dados_form,
        "dominios": dados_dom,
        "optativas": dados_opt,
        "materias": list(dados_mat_map.values()),
    })


@app.route("/api/admin/buscar-puc/<codigo>", methods=['GET'])
def api_admin_buscar_puc(codigo):
    info = sincronizar_curriculo.buscar_ementa_puc(codigo.strip().upper())
    if info.erro:
        return jsonify({"erro": info.erro}), 502
    return jsonify({
        "codigo": info.codigo,
        "nome": info.nome,
        "creditos": info.creditos,
        "ementa": info.ementa,
        "prereqs": info.prereqs,
        "correq": info.correqs,
        "ultima_atualizacao": info.ultima_atualizacao,
    })


@app.route("/api/admin/materia", methods=['POST'])
def api_admin_salvar_materia():
    bloqueio = _exigir_gravacao()
    if bloqueio:
        return bloqueio
    try:
        res = dados_admin.salvar_materia(request.json or {})
        _recarregar_cache_memoria()
        return jsonify(res)
    except Exception as e:
        return jsonify({"erro": str(e)}), 400


@app.route("/api/admin/materia/<codigo>/legada", methods=['PATCH'])
def api_admin_toggle_legada(codigo):
    bloqueio = _exigir_gravacao()
    if bloqueio:
        return bloqueio
    try:
        data = request.json or {}
        ativa = bool(data.get("ativa", True))
        res = dados_admin.definir_legada(codigo, ativa)
        _recarregar_cache_memoria()
        return jsonify(res)
    except Exception as e:
        return jsonify({"erro": str(e)}), 400


@app.route("/api/admin/escopo", methods=['POST'])
def api_admin_salvar_escopo():
    bloqueio = _exigir_gravacao()
    if bloqueio:
        return bloqueio
    try:
        res = dados_admin.salvar_escopo(request.json or {})
        _recarregar_cache_memoria()
        return jsonify(res)
    except Exception as e:
        return jsonify({"erro": str(e)}), 400


@app.route("/api/admin/importar-curriculo", methods=['POST'])
def api_admin_importar_curriculo():
    bloqueio = _exigir_gravacao()
    if bloqueio:
        return bloqueio
    try:
        data = request.json or {}
        res = dados_admin.importar_curriculo_para_sqlite(
            data.get("nome_formacao", ""),
            data.get("texto_curriculo", ""),
        )
        _recarregar_cache_memoria()
        return jsonify(res)
    except Exception as e:
        return jsonify({"erro": str(e)}), 400


if __name__ == "__main__":
    app.run(debug=True, port=5000)