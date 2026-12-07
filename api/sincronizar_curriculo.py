"""
Parser de currículo da PUC-Rio + sincronizador com ementa.aspx.
Executa exatamente os passos:
1. Lê todas as matérias do arquivo .txt do currículo.
2. Separa Obrigatórias (X) de Optativas/Eletivas (Y).
3. Lê cada optativa recursivamente via PUC-Rio (ementa.aspx?cd=...), registrando qual optativa puxou cada matéria.
4. Remove das opções das optativas quaisquer matérias que já são Obrigatórias (X).
5. Identifica optativas que ficaram com apenas 1 matéria (puxa ela mantendo a origem da optativa).
6. Busca pré-requisitos e co-requisitos de todas as matérias (X + optativas válidas) e filtra:
   só entra pré-requisito que esteja em X ou dentro das optativas válidas.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass, field
import html as html_lib
import json
import os
import re
import urllib.request
from typing import Dict, List, Set, Tuple

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DADOS_DIR = os.path.join(BASE_DIR, "dados")
CURRICULO_TXT = os.path.join(DADOS_DIR, "curriculo_eng_computacao.txt")
RELATORIO_JSON = os.path.join(DADOS_DIR, "resultado_eng_computacao.json")
LOGS_DIR = os.path.join(DADOS_DIR, "logs_passo_a_passo")
EMENTA_URL = "https://www.puc-rio.br/ferramentas/ementas/ementa.aspx?cd={codigo}"

RE_CODIGO = re.compile(r"^([A-Z]{3}\d{4})$")
RE_CODIGO_MD = re.compile(r"^\[([A-Z]{3}\d{4})\]\([^)]+\)$", re.IGNORECASE)
RE_PERIODO = re.compile(r"^(\d+º\s*PER[ÍI]ODO|PER[ÍI]ODO\s+LETIVO\s+INDETERMINADO)$", re.IGNORECASE)
RE_CH_EXT = re.compile(r"^\d+\s*h$", re.IGNORECASE)


@dataclass
class ItemCurriculo:
    codigo: str
    nome: str
    creditos: int
    periodo: str
    ch_extensao: str = ""


@dataclass
class EmentaInfo:
    codigo: str
    nome: str = ""
    creditos: int = 0
    ementa: str = ""
    prereqs: List[List[str]] = field(default_factory=lambda: [[]])
    correqs: List[List[str]] = field(default_factory=lambda: [[]])
    grupo_opcoes: List[Tuple[str, str]] = field(default_factory=list)  # [(cod, nome)]
    ultima_atualizacao: str = ""
    erro: str = ""


def eh_codigo_grupo(codigo: str) -> bool:
    return len(codigo) >= 4 and codigo[3] == "0"


def _normalizar_codigo(token: str) -> str:
    t = token.strip()
    m_md = RE_CODIGO_MD.match(t)
    if m_md:
        return m_md.group(1).upper()
    t_up = t.upper()
    if RE_CODIGO.match(t_up):
        return t_up
    return ""


def parsear_curriculo_txt(caminho: str) -> List[ItemCurriculo]:
    with open(caminho, "r", encoding="utf-8") as f:
        linhas_raw = [linha.strip() for linha in f if linha.strip()]

    # Expande linhas separadas por TAB (\t) vindas de cópia direta de tabelas HTML do navegador
    linhas: List[str] = []
    for linha in linhas_raw:
        if "\t" in linha:
            partes = [p.strip() for p in linha.split("\t") if p.strip()]
            linhas.extend(partes)
        else:
            linhas.append(linha)

    ignorar = {
        "Código",
        "Nome da Disciplina",
        "Créditos",
        "CH Semestral de Extensão",
    }

    itens: List[ItemCurriculo] = []
    periodo_atual = "INDETERMINADO"
    i = 0

    while i < len(linhas):
        linha = linhas[i]

        if linha in ignorar:
            i += 1
            continue

        if linha.startswith("Total de créditos:") or linha.startswith("Carga Horária"):
            break

        if RE_PERIODO.match(linha):
            periodo_atual = linha.upper()
            i += 1
            continue

        codigo = _normalizar_codigo(linha)
        if codigo:
            nome = linhas[i + 1] if i + 1 < len(linhas) else ""
            cred_str = linhas[i + 2] if i + 2 < len(linhas) else "0"
            creditos = int(cred_str) if cred_str.isdigit() else 0
            i += 3

            ch_ext = ""
            if i < len(linhas) and RE_CH_EXT.match(linhas[i]):
                ch_ext = linhas[i]
                i += 1

            itens.append(
                ItemCurriculo(
                    codigo=codigo,
                    nome=nome,
                    creditos=creditos,
                    periodo=periodo_atual,
                    ch_extensao=ch_ext,
                )
            )
        else:
            i += 1

    return itens


def _limpar_texto(raw: str) -> str:
    sem_tags = re.sub(r"<[^>]+>", " ", raw)
    decodificado = html_lib.unescape(sem_tags)
    return re.sub(r"\s+", " ", decodificado).strip()


def _extrair_grupos_requisitos(bloco_html: str) -> List[List[str]]:
    if not bloco_html:
        return [[]]

    # Cada bloco entre "<p>ou</p>" é um grupo E (AND), mesmo que contenha "<span> e </span>" dentro
    partes_ou = re.split(r"<p>\s*ou\s*</p>", bloco_html, flags=re.I)

    grupos: List[List[str]] = []
    vistos = set()
    for parte in partes_ou:
        codigos = [c.upper() for c in re.findall(r"ementa\.aspx\?cd=([A-Z0-9]+)", parte, flags=re.I)]
        if codigos:
            chave = tuple(codigos)
            if chave not in vistos:
                vistos.add(chave)
                grupos.append(codigos)

    return grupos if grupos else [[]]


def buscar_ementa_puc(codigo: str, timeout: int = 12) -> EmentaInfo:
    url = EMENTA_URL.format(codigo=codigo)
    req = urllib.request.Request(
        url,
        headers={"User-Agent": "Mozilla/5.0 (MentorGradus/1.0)"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_html = resp.read().decode("utf-8", errors="ignore")
    except Exception as exc:
        return EmentaInfo(codigo=codigo, erro=str(exc))

    info = EmentaInfo(codigo=codigo)

    m_tit = re.search(r'<span[^>]+id=["\']hTitulo["\'][^>]*>(.*?)</span>', raw_html, flags=re.S | re.I)
    if m_tit:
        info.nome = _limpar_texto(m_tit.group(1))

    m_cred = re.search(r'<div[^>]+id=["\']hCreditos["\'][^>]*>(.*?)</div>', raw_html, flags=re.S | re.I)
    if m_cred:
        m_num = re.search(r"(\d+)", _limpar_texto(m_cred.group(1)))
        if m_num:
            info.creditos = int(m_num.group(1))

    m_em = re.search(r'<span[^>]+id=["\']pEmenta["\'][^>]*>(.*?)</span>', raw_html, flags=re.S | re.I)
    if m_em:
        info.ementa = _limpar_texto(m_em.group(1))

    m_upd = re.search(r'<p[^>]+id=["\']pUltimaAtualizacao["\'][^>]*>(.*?)</p>', raw_html, flags=re.S | re.I)
    if m_upd:
        info.ultima_atualizacao = _limpar_texto(m_upd.group(1))

    m_grupo = re.search(r'<fieldset[^>]+id=["\']grupoDisciplina["\'][^>]*>(.*?)</fieldset>', raw_html, flags=re.S | re.I)
    if m_grupo:
        pares = re.findall(
            r"<p>\s*<a[^>]+href=['\"]ementa\.aspx\?cd=([A-Z0-9]+)['\"][^>]*>[^<]+</a>\s*<span>(.*?)</span>\s*</p>",
            m_grupo.group(1),
            flags=re.S | re.I,
        )
        info.grupo_opcoes = [(c.upper(), _limpar_texto(n)) for c, n in pares]

    m_pre = re.search(r'<fieldset[^>]+id=["\']prerequisito["\'][^>]*>(.*?)</fieldset>', raw_html, flags=re.S | re.I)
    if m_pre:
        info.prereqs = _extrair_grupos_requisitos(m_pre.group(1))

    m_cor = re.search(r'<fieldset[^>]+id=["\']corequisito["\'][^>]*>(.*?)</fieldset>', raw_html, flags=re.S | re.I)
    if m_cor:
        info.correqs = _extrair_grupos_requisitos(m_cor.group(1))

    return info


def executar_pipeline(caminho_txt: str = CURRICULO_TXT, salvar_json: str = RELATORIO_JSON) -> dict:
    # Passo 1: Ler todas as matérias do .txt
    itens = parsear_curriculo_txt(caminho_txt)

    # Passo 2: Separar Obrigatórias (X) de Optativas/Eletivas (Y)
    obrigatorias: Dict[str, ItemCurriculo] = {}
    optativas_raiz: Dict[str, ItemCurriculo] = {}

    for item in itens:
        if eh_codigo_grupo(item.codigo):
            if item.codigo not in optativas_raiz:
                optativas_raiz[item.codigo] = item
            else:
                optativas_raiz[item.codigo].creditos += item.creditos
        else:
            obrigatorias[item.codigo] = item

    codigos_obrigatorias: Set[str] = set(obrigatorias.keys())

    # Passo 3: Ler cada optativa recursivamente na PUC-Rio
    cache_ementas: Dict[str, EmentaInfo] = {}
    optativa_para_materias: Dict[str, List[str]] = {}
    materia_puxada_por: Dict[str, List[str]] = {}
    removidas_por_ser_obrigatoria: Dict[str, List[str]] = {}

    def resolver_optativa_recursivo(grupo_cod: str, origem_raiz: str, visitados: Set[str]) -> List[str]:
        if grupo_cod in visitados:
            return []
        visitados.add(grupo_cod)

        if grupo_cod not in cache_ementas:
            cache_ementas[grupo_cod] = buscar_ementa_puc(grupo_cod)
        info = cache_ementas[grupo_cod]

        coletadas: List[str] = []
        for sub_cod, _ in info.grupo_opcoes:
            if eh_codigo_grupo(sub_cod):
                coletadas.extend(resolver_optativa_recursivo(sub_cod, origem_raiz, visitados))
            else:
                coletadas.append(sub_cod)
        return coletadas

    for grupo_cod in optativas_raiz:
        brutas = resolver_optativa_recursivo(grupo_cod, grupo_cod, set())
        # Preserva ordem e remove duplicatas
        vistas: Set[str] = set()
        unicas = []
        for c in brutas:
            if c not in vistas:
                vistas.add(c)
                unicas.append(c)

        # Passo 4: Retirar das opções quaisquer matérias que já são obrigatórias (X)
        filtradas = []
        removidas = []
        for c in unicas:
            if c in codigos_obrigatorias:
                removidas.append(c)
            else:
                filtradas.append(c)
                materia_puxada_por.setdefault(c, [])
                if grupo_cod not in materia_puxada_por[c]:
                    materia_puxada_por[c].append(grupo_cod)

        optativa_para_materias[grupo_cod] = filtradas
        if removidas:
            removidas_por_ser_obrigatoria[grupo_cod] = removidas

    # Passo 5: Optativas que ficaram com apenas 1 matéria
    optativas_unicas = {
        grupo_cod: opcoes[0]
        for grupo_cod, opcoes in optativa_para_materias.items()
        if len(opcoes) == 1
    }

    # Conjunto permitido (X U matérias das optativas válidas)
    codigos_optativas_materias: Set[str] = set(materia_puxada_por.keys())
    catalogo_permitido: Set[str] = codigos_obrigatorias | codigos_optativas_materias

    # Passo 6: Buscar pré-requisitos de todas as matérias do catálogo permitido (em paralelo)
    a_buscar = [c for c in sorted(catalogo_permitido) if c not in cache_ementas]
    with ThreadPoolExecutor(max_workers=10) as pool:
        futuros = {pool.submit(buscar_ementa_puc, c): c for c in a_buscar}
        for fut in as_completed(futuros):
            cod = futuros[fut]
            cache_ementas[cod] = fut.result()

    materias_finais: Dict[str, dict] = {}
    prereqs_ignorados: Dict[str, List[str]] = {}

    for cod in sorted(catalogo_permitido):
        info = cache_ementas[cod]
        item_txt = obrigatorias.get(cod)

        prereqs_filtrados: List[List[str]] = []
        ignorados_mat: List[str] = []
        grupos_vistos = set()

        for grupo in info.prereqs:
            if not grupo:
                continue
            for r in grupo:
                if r and r not in catalogo_permitido and r not in ignorados_mat:
                    ignorados_mat.append(r)
            # Um grupo E (AND) só é válido se TODAS as matérias dele estiverem no catálogo
            if all(r in catalogo_permitido for r in grupo):
                chave = tuple(grupo)
                if chave not in grupos_vistos:
                    grupos_vistos.add(chave)
                    prereqs_filtrados.append(grupo)

        if not prereqs_filtrados:
            prereqs_filtrados = [[]]

        correqs_filtrados: List[List[str]] = []
        cor_vistos = set()
        for grupo in info.correqs:
            if grupo and all(r in catalogo_permitido for r in grupo):
                chave = tuple(grupo)
                if chave not in cor_vistos:
                    cor_vistos.add(chave)
                    correqs_filtrados.append(grupo)
        if not correqs_filtrados:
            correqs_filtrados = [[]]

        if ignorados_mat:
            prereqs_ignorados[cod] = ignorados_mat

        materias_finais[cod] = {
            "codigo": cod,
            "nome": (item_txt.nome if item_txt else info.nome) or cod,
            "creditos": item_txt.creditos if (item_txt and item_txt.creditos) else info.creditos,
            "periodo_curriculo": item_txt.periodo if item_txt else None,
            "origem": "obrigatoria" if cod in codigos_obrigatorias else "optativa",
            "puxada_por_optativas": materia_puxada_por.get(cod, []),
            "prereqs_filtrados": prereqs_filtrados,
            "correqs_filtrados": correqs_filtrados,
            "ementa": info.ementa,
            "ultima_atualizacao": info.ultima_atualizacao,
            "erro_fetch": info.erro,
        }

    resultado = {
        "resumo": {
            "total_obrigatorias": len(codigos_obrigatorias),
            "total_grupos_optativas": len(optativas_raiz),
            "total_materias_das_optativas": len(codigos_optativas_materias),
            "total_catalogo_permitido": len(catalogo_permitido),
            "optativas_com_apenas_1_opcao": optativas_unicas,
            "erros_fetch": sum(1 for m in materias_finais.values() if m["erro_fetch"]),
        },
        "optativas_grupos": {
            cod: {
                "nome": optativas_raiz[cod].nome,
                "creditos": optativas_raiz[cod].creditos,
                "periodo": optativas_raiz[cod].periodo,
                "opcoes_validas": optativa_para_materias.get(cod, []),
                "removidas_por_ser_obrigatoria": removidas_por_ser_obrigatoria.get(cod, []),
            }
            for cod in optativas_raiz
        },
        "materias": materias_finais,
        "prereqs_ignorados_fora_do_catalogo": prereqs_ignorados,
    }

    if salvar_json:
        with open(salvar_json, "w", encoding="utf-8") as f:
            json.dump(resultado, f, ensure_ascii=False, indent=2)

    gerar_logs_passo_a_passo(
        itens=itens,
        obrigatorias=obrigatorias,
        optativas_raiz=optativas_raiz,
        optativa_para_materias=optativa_para_materias,
        materia_puxada_por=materia_puxada_por,
        removidas_por_ser_obrigatoria=removidas_por_ser_obrigatoria,
        optativas_unicas=optativas_unicas,
        cache_ementas=cache_ementas,
        materias_finais=materias_finais,
        prereqs_ignorados=prereqs_ignorados,
    )

    return resultado


def gerar_logs_passo_a_passo(
    itens: List[ItemCurriculo],
    obrigatorias: Dict[str, ItemCurriculo],
    optativas_raiz: Dict[str, ItemCurriculo],
    optativa_para_materias: Dict[str, List[str]],
    materia_puxada_por: Dict[str, List[str]],
    removidas_por_ser_obrigatoria: Dict[str, List[str]],
    optativas_unicas: Dict[str, str],
    cache_ementas: Dict[str, EmentaInfo],
    materias_finais: Dict[str, dict],
    prereqs_ignorados: Dict[str, List[str]],
    pasta_logs: str = LOGS_DIR,
) -> None:
    os.makedirs(pasta_logs, exist_ok=True)

    # Passo 1
    linhas_p1 = [f"PASSO 1 - LEITURA DO CURRÍCULO ({len(itens)} registros)", "=" * 60]
    for it in itens:
        ext = f" | Ext: {it.ch_extensao}" if it.ch_extensao else ""
        linhas_p1.append(f"[{it.periodo}] {it.codigo} - {it.nome} ({it.creditos} cred{ext})")
    with open(os.path.join(pasta_logs, "01_leitura_curriculo.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p1) + "\n")

    # Passo 2
    linhas_p2 = [
        f"PASSO 2 - SEPARAÇÃO OBRIGATÓRIAS ({len(obrigatorias)}) vs OPTATIVAS/ELETIVAS ({len(optativas_raiz)})",
        "=" * 60,
        "\n--- OBRIGATÓRIAS (X) ---",
    ]
    for cod, it in obrigatorias.items():
        linhas_p2.append(f"  {cod} | {it.nome} ({it.creditos} cred) [{it.periodo}]")
    linhas_p2.append("\n--- OPTATIVAS / ELETIVAS (Y) ---")
    for cod, it in optativas_raiz.items():
        linhas_p2.append(f"  {cod} | {it.nome} ({it.creditos} cred) [{it.periodo}]")
    with open(os.path.join(pasta_logs, "02_separacao_obrigatorias_e_optativas.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p2) + "\n")

    # Passo 3
    linhas_p3 = [
        "PASSO 3 - REQUISIÇÕES E LEITURA RECURSIVA DAS OPTATIVAS NA PUC-RIO",
        "=" * 60,
    ]
    for cod_opt, it in optativas_raiz.items():
        info = cache_ementas.get(cod_opt)
        linhas_p3.append(f"\n[GET] {EMENTA_URL.format(codigo=cod_opt)}")
        linhas_p3.append(f"Grupo: {cod_opt} - {it.nome}")
        if info and info.grupo_opcoes:
            for sub_cod, sub_nome in info.grupo_opcoes:
                tipo = "SUBGRUPO" if eh_codigo_grupo(sub_cod) else "MATÉRIA"
                linhas_p3.append(f"  -> ({tipo}) {sub_cod} - {sub_nome}")
        else:
            linhas_p3.append("  -> (sem opções retornadas pela PUC-Rio)")

    linhas_p3.append("\n--- MAPA: MATÉRIA <- PUXADA POR QUAL(IS) OPTATIVA(S) ---")
    for mat_cod in sorted(materia_puxada_por.keys()):
        nome_mat = cache_ementas[mat_cod].nome if mat_cod in cache_ementas else ""
        linhas_p3.append(f"  {mat_cod} ({nome_mat}) <- {', '.join(materia_puxada_por[mat_cod])}")
    with open(os.path.join(pasta_logs, "03_optativas_recursivas_puc.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p3) + "\n")

    # Passo 4
    linhas_p4 = [
        "PASSO 4 - REMOÇÃO DE OBRIGATÓRIAS DE DENTRO DAS OPTATIVAS",
        "=" * 60,
    ]
    for cod_opt in optativas_raiz:
        rem = removidas_por_ser_obrigatoria.get(cod_opt, [])
        validas = optativa_para_materias.get(cod_opt, [])
        linhas_p4.append(f"\n{cod_opt} ({optativas_raiz[cod_opt].nome}):")
        linhas_p4.append(f"  Removidas por serem obrigatórias: {rem if rem else 'nenhuma'}")
        linhas_p4.append(f"  Opções válidas ({len(validas)}): {', '.join(validas) if validas else 'nenhuma'}")
    with open(os.path.join(pasta_logs, "04_optativas_sem_obrigatorias.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p4) + "\n")

    # Passo 5
    linhas_p5 = [
        "PASSO 5 - OPTATIVAS QUE FICARAM COM APENAS 1 MATÉRIA",
        "=" * 60,
    ]
    if optativas_unicas:
        for cod_opt, mat_cod in optativas_unicas.items():
            linhas_p5.append(f"  {cod_opt} -> puxa {mat_cod} (origem mantida: {cod_opt})")
    else:
        linhas_p5.append("  Nenhuma optativa ficou com exatamente 1 opção.")
    with open(os.path.join(pasta_logs, "05_optativas_com_1_opcao.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p5) + "\n")

    # Passo 6
    linhas_p6 = [
        f"PASSO 6 - PRÉ-REQUISITOS FILTRADOS ({len(materias_finais)} matérias no catálogo permitido)",
        "=" * 60,
    ]
    for cod in sorted(materias_finais.keys()):
        m = materias_finais[cod]
        info = cache_ementas[cod]
        origem = "OBRIGATÓRIA" if m["origem"] == "obrigatoria" else f"OPTATIVA ({', '.join(m['puxada_por_optativas'])})"
        linhas_p6.append(f"\n[GET] {EMENTA_URL.format(codigo=cod)}")
        linhas_p6.append(f"{cod} - {m['nome']} ({m['creditos']} cred) | {origem}")
        linhas_p6.append(f"  Prereqs BRUTOS (PUC):    {info.prereqs}")
        linhas_p6.append(f"  Prereqs FILTRADOS:       {m['prereqs_filtrados']}")
        ign = prereqs_ignorados.get(cod, [])
        linhas_p6.append(f"  Prereqs IGNORADOS:       {ign if ign else 'nenhum'}")
    with open(os.path.join(pasta_logs, "06_prerequisitos_filtrados.txt"), "w", encoding="utf-8") as f:
        f.write("\n".join(linhas_p6) + "\n")


if __name__ == "__main__":
    res = executar_pipeline()
    print("=== RESUMO ===")
    print(json.dumps(res["resumo"], ensure_ascii=False, indent=2))
    print("\n=== OPTATIVAS (Qtd opções válidas) ===")
    for cod, g in res["optativas_grupos"].items():
        print(
            f"  {cod} ({g['nome']}): {len(g['opcoes_validas'])} opções"
            + (f" | removidas por obrig.: {g['removidas_por_ser_obrigatoria']}" if g["removidas_por_ser_obrigatoria"] else "")
        )
    print(f"\nMatérias com pré-requisitos ignorados (fora do catálogo): {len(res['prereqs_ignorados_fora_do_catalogo'])}")
    print(f"Relatório completo salvo em: {RELATORIO_JSON}")
