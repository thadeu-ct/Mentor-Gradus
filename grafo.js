// =========================================================
//  MENTOR GRADUS - GRAFO.JS (Níveis + Centralidade + Specs)
// =========================================================

const substituicoesOptativas = {};

// --- BLOCO DE SEGURANÇA ---
window.salvarBoardLocal = function() { console.log("🔒 Salvar bloqueado no Grafo."); };
window.adicionarColunaPeriodo = function() { console.log("🔒 Adicionar Coluna bloqueado."); };

window.carregarBoardLocal = function() {
    const salvo = localStorage.getItem('mentorGradus_Estado');
    if (!salvo) return;
    const dados = JSON.parse(salvo);

    const restaurar = (sel, drop, lista) => {
        const area = document.querySelector(sel);
        const dropdown = document.querySelector(drop);
        if (!area) return;
        area.innerHTML = '';
        if (!lista) return;
        lista.forEach(val => {
            const span = document.createElement('span');
            span.className = 'chip-selected';
            span.dataset.value = val;
            const texto = val.startsWith("Engenharia de ") ? "Eng. " + val.substring(14) : val;
            span.innerHTML = `${texto} <i class="fas fa-times"></i>`;
            area.appendChild(span);
            if (dropdown) {
                const op = dropdown.querySelector(`.chip[data-value="${val}"]`);
                if (op) op.classList.add('disabled');
            }
        });
    };

    restaurar("#formacoes-selection", "#formacoes-options", dados.selecoes.formacoes);
    restaurar("#dominios-selection", "#dominios-options", dados.selecoes.dominios);

    if (typeof window.atualizarEnfasesDisponiveis === 'function') window.atualizarEnfasesDisponiveis();

    if (dados.selecoes.enfase) {
        const area = document.querySelector("#enfase-selection");
        const drop = document.querySelector("#enfase-options");
        if (area && drop && drop.querySelector(`.chip[data-value="${dados.selecoes.enfase}"]`)) {
            const span = document.createElement('span');
            span.className = 'chip-selected';
            span.dataset.value = dados.selecoes.enfase;
            span.innerHTML = `${dados.selecoes.enfase} <i class="fas fa-times"></i>`;
            area.innerHTML = '';
            area.appendChild(span);
        }
    }
    setTimeout(atualizarGrafoLogica, 500);
};

window.selecionarMateriaDoModal = function(materia) {
    const codigoGrupo = window.grupoSendoEditado;
    if (codigoGrupo) {
        substituicoesOptativas[codigoGrupo] = materia;
        document.getElementById('modal-selecao')?.classList.add('escondido');
        document.getElementById('modal-backdrop')?.classList.add('escondido');
        atualizarGrafoLogica();
    }
};

window.processarEstadoDoBackend = function() {
    if (typeof window.atualizarEnfasesDisponiveis === 'function') window.atualizarEnfasesDisponiveis();
    atualizarGrafoLogica();
};

// --- INICIALIZAÇÃO ---
document.addEventListener("DOMContentLoaded", () => {
    try {
        if (typeof cytoscapeDagre !== 'undefined') cytoscape.use(cytoscapeDagre);
    } catch (e) {
        console.log("Aviso: Layout Dagre já registrado.");
    }

    window.atualizarGrafo = atualizarGrafoLogica;

    const toggleBtn = document.getElementById("toggle-sidebar-btn");
    const cyDiv = document.getElementById("cy");
    if (toggleBtn && cyDiv) {
        toggleBtn.addEventListener("click", () => {
            cyDiv.classList.toggle("recolhido");
            setTimeout(() => {
                if (window.cyInstance) {
                    window.cyInstance.resize();
                    ajustarCameraInicial(window.cyInstance);
                }
            }, 350);
        });
    }

    inicializarControlesZoom();
});

function inicializarControlesZoom() {
    const zoomInBtn = document.getElementById('grafo-zoom-in');
    const zoomOutBtn = document.getElementById('grafo-zoom-out');
    const fitBtn = document.getElementById('grafo-fit');

    if (zoomInBtn) {
        zoomInBtn.addEventListener('click', () => {
            if (!window.cyInstance) return;
            const cy = window.cyInstance;
            cy.zoom({
                level: Math.min(cy.maxZoom(), cy.zoom() * 1.25),
                renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
            });
        });
    }

    if (zoomOutBtn) {
        zoomOutBtn.addEventListener('click', () => {
            if (!window.cyInstance) return;
            const cy = window.cyInstance;
            cy.zoom({
                level: Math.max(cy.minZoom(), cy.zoom() * 0.8),
                renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 }
            });
        });
    }

    if (fitBtn) {
        fitBtn.addEventListener('click', () => {
            if (!window.cyInstance) return;
            window.cyInstance.fit(window.cyInstance.elements(), 30);
        });
    }
}

function resumirNome(nome, codigo) {
    if (!nome || nome === codigo) return '';
    const lim = 28;
    const texto = nome.length > lim ? nome.slice(0, lim - 1).trimEnd() + '…' : nome;
    return texto;
}

function atualizarGrafoLogica() {
    const container = document.getElementById('cy');
    const formacoesChips = Array.from(document.querySelectorAll("#formacoes-selection .chip-selected"));
    const dominiosChips = Array.from(document.querySelectorAll("#dominios-selection .chip-selected"));

    if (formacoesChips.length === 0 && dominiosChips.length === 0) {
        if (window.cyInstance) {
            window.cyInstance.destroy();
            window.cyInstance = null;
        }
        esconderTooltip();
        if (container) {
            container.innerHTML = '<div style="display:flex; height:100%; align-items:center; justify-content:center; color:#777; font-size:1.15rem; padding:2rem; text-align:center;">Selecione uma Formação ou Domínio na barra lateral para visualizar o grafo.</div>';
        }
        return;
    }

    if (container && container.innerText.includes("Selecione")) container.innerHTML = '';

    const mapaMaterias = new Map();
    (window.dadosMaterias || []).forEach(m => {
        if (m && m.codigo) mapaMaterias.set(m.codigo, m);
    });

    const codigosParaExibir = new Set();
    const gruposOptativasCurso = new Set();
    const adicionar = (lista) => { if (lista) lista.forEach(c => codigosParaExibir.add(c)); };
    const adicionarGrupos = (lista) => { if (lista) lista.forEach(g => { if (g && g[0]) gruposOptativasCurso.add(g[0]); }); };

    const enfaseChip = document.querySelector("#enfase-selection .chip-selected");
    const nomeEnfase = enfaseChip ? enfaseChip.dataset.value : null;

    formacoesChips.forEach(chip => {
        const dados = window.dadosFormacoes?.[chip.dataset.value];
        if (dados) {
            adicionar(dados.obrigatórias);
            adicionarGrupos(dados.optativas);
            adicionarGrupos(dados.eletivas);
            if (nomeEnfase && dados.enfase && dados.enfase[nomeEnfase]) {
                adicionar(dados.enfase[nomeEnfase].obrigatórias);
                adicionarGrupos(dados.enfase[nomeEnfase].optativas);
                adicionarGrupos(dados.enfase[nomeEnfase].eletivas);
            }
        }
    });

    dominiosChips.forEach(chip => {
        const dados = window.dadosDominios?.[chip.dataset.value];
        if (dados) {
            adicionar(dados.obrigatórias);
            adicionarGrupos(dados.optativas);
        }
    });

    const nodesMap = new Map();
    const edges = [];
    const edgeIds = new Set();

    const criarNo = (codigo, nomeFallback, tipo, metaExtra = null) => {
        if (!codigo || nodesMap.has(codigo)) return;

        const matMeta = metaExtra || mapaMaterias.get(codigo);
        const nomeCompleto = (matMeta && matMeta.nome) ? matMeta.nome : (nomeFallback || codigo);
        const creditos = (matMeta && typeof matMeta.creditos === 'number') ? matMeta.creditos : null;
        const minCred = (matMeta && typeof matMeta['min-cred'] === 'number') ? matMeta['min-cred'] : 0;

        const resumo = resumirNome(nomeCompleto, codigo);
        const label = resumo ? `${codigo}\n${resumo}` : codigo;

        nodesMap.set(codigo, {
            group: 'nodes',
            data: {
                id: codigo,
                label: label,
                fullName: nomeCompleto,
                creditos: creditos,
                minCred: minCred,
                tipo: tipo,
                nivel: 0,
                trancaTotal: 0,
                trancaDireto: 0
            }
        });
    };

    const adicionarAresta = (id, source, target, classe) => {
        if (!source || !target || source === target || edgeIds.has(id)) return;
        edgeIds.add(id);
        edges.push({
            group: 'edges',
            data: { id, source, target },
            classes: classe
        });
    };

    const materiasBase = (window.dadosMaterias || []).filter(m => codigosParaExibir.has(m.codigo));
    materiasBase.forEach(mat => criarNo(mat.codigo, mat.nome, 'normal', mat));

    // Compacta grupos de optativas do curso cujas opções aparecem todas como pré-requisitos OU
    const compactarPrereqsComGrupos = (prereqs) => {
        if (!prereqs || prereqs.length === 0) return [[]];
        const simplesSet = new Set(
            prereqs.filter(g => g && g.length === 1).map(g => g[0])
        );
        const gruposSubstituidos = [];
        const codigosCobertos = new Set();

        gruposOptativasCurso.forEach(codGrupo => {
            const opcoes = window.dadosOptativas?.[codGrupo]?.['Opções'] || [];
            if (opcoes.length >= 2 && opcoes.every(op => simplesSet.has(op))) {
                gruposSubstituidos.push([codGrupo]);
                opcoes.forEach(op => codigosCobertos.add(op));
            }
        });

        if (gruposSubstituidos.length === 0) return prereqs;

        const resultado = [];
        prereqs.forEach(g => {
            if (g && g.length === 1 && codigosCobertos.has(g[0])) return;
            if (g && g.length > 0) resultado.push(g);
        });
        return [...gruposSubstituidos, ...resultado];
    };

    const conectarPrereqsComunsDoGrupo = (codGrupo) => {
        const opcoes = window.dadosOptativas?.[codGrupo]?.['Opções'] || [];
        if (opcoes.length === 0) return;

        // Encontra pré-requisitos (simples) presentes em TODAS as opções do grupo
        let comuns = null;
        opcoes.forEach(opCod => {
            const opMat = mapaMaterias.get(opCod);
            const simples = new Set(
                (opMat?.prereqs || [])
                    .filter(g => g && g.length === 1 && codigosParaExibir.has(g[0]))
                    .map(g => g[0])
            );
            if (comuns === null) {
                comuns = simples;
            } else {
                comuns = new Set([...comuns].filter(x => simples.has(x)));
            }
        });

        if (comuns && comuns.size > 0) {
            comuns.forEach(reqCod => {
                criarNo(reqCod, reqCod, 'normal');
                adicionarAresta(`e_${reqCod}_${codGrupo}`.replace(/\s/g, ''), reqCod, codGrupo, 'prerequisito');
            });
        }
    };

    materiasBase.forEach(mat => {
        const prereqsCompactados = compactarPrereqsComGrupos(mat.prereqs);
        if (prereqsCompactados) {
            prereqsCompactados.forEach(grupo => {
                grupo.forEach(req => {
                    if (!req) return;

                    // Se tem pelo menos 4 letras e o 4º caractere (índice 3) é '0' -> É Grupo (Ex: INF0307, CRE0712)
                    const ehGrupo = (req.length >= 4 && req[3] === '0');
                    let origem = req;

                    if (ehGrupo && substituicoesOptativas[req]) {
                        const matEscolhida = substituicoesOptativas[req];
                        origem = matEscolhida.codigo;
                        criarNo(matEscolhida.codigo, matEscolhida.nome, 'escolhida', matEscolhida);
                        if (matEscolhida.prereqs) {
                            matEscolhida.prereqs.forEach(g => g.forEach(p => {
                                if (!p) return;
                                criarNo(p, p, 'normal');
                                adicionarAresta(`e_${p}_${origem}`.replace(/\s/g, ''), p, origem, 'prerequisito');
                            }));
                        }
                    } else if (ehGrupo) {
                        const dadosGrupo = window.dadosOptativas?.[req];
                        const nomeGrupo = dadosGrupo ? (dadosGrupo.nome || "Grupo de Optativa") : "Grupo de Optativa";
                        const credGrupo = dadosGrupo && typeof dadosGrupo.creditos === 'number' ? dadosGrupo.creditos : null;
                        criarNo(req, nomeGrupo, 'optativa', { nome: nomeGrupo, creditos: credGrupo, 'min-cred': 0 });
                        conectarPrereqsComunsDoGrupo(req);
                    } else {
                        criarNo(req, req, 'normal');
                        // Se esse pré-requisito não estava em materiasBase, ainda conecta seus próprios pré-reqs já existentes no grafo
                        const reqMat = mapaMaterias.get(req);
                        if (reqMat && reqMat.prereqs && !codigosParaExibir.has(req)) {
                            reqMat.prereqs.forEach(g => g.forEach(p => {
                                if (p && codigosParaExibir.has(p)) {
                                    criarNo(p, p, 'normal');
                                    adicionarAresta(`e_${p}_${req}`.replace(/\s/g, ''), p, req, 'prerequisito');
                                }
                            }));
                        }
                    }

                    adicionarAresta(`e_${origem}_${mat.codigo}`.replace(/\s/g, ''), origem, mat.codigo, 'prerequisito');
                });
            });
        }

        if (mat.correq) {
            mat.correq.forEach(grupo => {
                grupo.forEach(req => {
                    if (!req) return;
                    criarNo(req, req, 'normal');
                    adicionarAresta(`e_cor_${req}_${mat.codigo}`.replace(/\s/g, ''), req, mat.codigo, 'correquisito');
                });
            });
        }
    });

    const nodes = Array.from(nodesMap.values());
    calcularLayoutPorNiveis(nodes, edges);

    desenharCytoscape([...nodes, ...edges]);
}

/**
 * Calcula níveis topológicos (Nível 0 = sem pré-requisitos, Nível N = 1 + max nível dos pré-requisitos)
 * e ordena cada nível colocando no centro as matérias que trancam mais matérias seguintes.
 */
function calcularLayoutPorNiveis(nodes, edges) {
    const prereqsDe = new Map();
    const liberaDe = new Map();
    const nivel = new Map();

    nodes.forEach(n => {
        prereqsDe.set(n.data.id, []);
        liberaDe.set(n.data.id, []);
        nivel.set(n.data.id, 0);
    });

    edges.forEach(e => {
        if (e.classes !== 'prerequisito') return;
        const { source, target } = e.data;
        if (prereqsDe.has(target) && liberaDe.has(source)) {
            prereqsDe.get(target).push(source);
            liberaDe.get(source).push(target);
        }
    });

    // Relaxação para calcular o maior caminho desde uma raiz (Nível 0)
    const maxIter = Math.max(1, nodes.length);
    for (let iter = 0; iter < maxIter; iter++) {
        let mudou = false;
        edges.forEach(e => {
            if (e.classes !== 'prerequisito') return;
            const u = e.data.source;
            const v = e.data.target;
            const novoNivel = (nivel.get(u) || 0) + 1;
            if (novoNivel > (nivel.get(v) || 0)) {
                nivel.set(v, novoNivel);
                mudou = true;
            }
        });
        if (!mudou) break;
    }

    // Calcula quantas matérias cada nó tranca (direta e transitivamente)
    const contarSucessores = (inicio) => {
        const visitados = new Set();
        const fila = [...(liberaDe.get(inicio) || [])];
        while (fila.length > 0) {
            const atual = fila.shift();
            if (visitados.has(atual) || atual === inicio) continue;
            visitados.add(atual);
            const prox = liberaDe.get(atual) || [];
            prox.forEach(p => {
                if (!visitados.has(p)) fila.push(p);
            });
        }
        return visitados.size;
    };

    const gruposPorNivel = new Map();
    nodes.forEach(n => {
        const id = n.data.id;
        const lv = nivel.get(id) || 0;
        const trancaTotal = contarSucessores(id);
        const trancaDireto = (liberaDe.get(id) || []).length;

        n.data.nivel = lv;
        n.data.trancaTotal = trancaTotal;
        n.data.trancaDireto = trancaDireto;

        if (!gruposPorNivel.has(lv)) gruposPorNivel.set(lv, []);
        gruposPorNivel.get(lv).push(n);
    });

    const X_SPACING = 176;
    const Y_SPACING = 128;

    // Para cada nível, ordena por impacto (trancaTotal desc) e posiciona do centro para as bordas
    gruposPorNivel.forEach((lista, lv) => {
        lista.sort((a, b) => {
            if (b.data.trancaTotal !== a.data.trancaTotal) return b.data.trancaTotal - a.data.trancaTotal;
            if (b.data.trancaDireto !== a.data.trancaDireto) return b.data.trancaDireto - a.data.trancaDireto;
            return a.data.id.localeCompare(b.data.id);
        });

        // Distribui do centro para fora: [..., idx 3, idx 1, idx 0 (centro), idx 2, idx 4, ...]
        const ordenadosCentro = [];
        lista.forEach((no, idx) => {
            if (idx % 2 === 0) {
                ordenadosCentro.push(no);
            } else {
                ordenadosCentro.unshift(no);
            }
        });

        const total = ordenadosCentro.length;
        const deslocamentoCentro = (total - 1) / 2;

        ordenadosCentro.forEach((no, posIdx) => {
            no.position = {
                x: (posIdx - deslocamentoCentro) * X_SPACING,
                y: lv * Y_SPACING
            };
        });
    });
}

function ajustarCameraInicial(cy) {
    if (!cy || cy.elements().length === 0) return;
    cy.fit(cy.elements(), 35);

    // Evita que grafos muito largos fiquem minúsculos demais na abertura
    const ZOOM_MINIMO_LEGIVEL = 0.58;
    if (cy.zoom() < ZOOM_MINIMO_LEGIVEL) {
        cy.zoom(ZOOM_MINIMO_LEGIVEL);
        cy.center();
    }
}

function desenharCytoscape(elements) {
    const container = document.getElementById('cy');

    const estilo = [
        {
            selector: 'node',
            style: {
                'shape': 'round-rectangle',
                'background-color': '#ffffff',
                'border-width': 1.5,
                'border-color': '#95a5a6',
                'label': 'data(label)',
                'text-valign': 'center',
                'text-halign': 'center',
                'text-wrap': 'wrap',
                'text-max-width': '132px',
                'width': '148px',
                'height': '58px',
                'font-size': '11px',
                'font-weight': '600',
                'line-height': 1.25,
                'color': '#2c3e50'
            }
        },
        {
            selector: 'node[tipo="optativa"]',
            style: {
                'background-color': '#fff3e0',
                'border-color': '#e67e22',
                'color': '#d35400',
                'border-style': 'dashed'
            }
        },
        {
            selector: 'node[tipo="escolhida"]',
            style: {
                'background-color': '#e8f8f5',
                'border-color': '#1abc9c',
                'color': '#117864'
            }
        },
        {
            selector: 'edge',
            style: {
                'width': 1.4,
                'curve-style': 'bezier',
                'arrow-scale': 0.9
            }
        },
        {
            selector: 'edge.prerequisito',
            style: {
                'line-color': '#95a5a6',
                'target-arrow-color': '#95a5a6',
                'target-arrow-shape': 'triangle'
            }
        },
        {
            selector: 'edge.correquisito',
            style: {
                'line-color': '#bdc3c7',
                'target-arrow-color': '#bdc3c7',
                'target-arrow-shape': 'circle',
                'line-style': 'dashed'
            }
        },
        {
            selector: '.highlight',
            style: {
                'background-color': '#d6eaf8',
                'border-color': '#3498db',
                'border-width': 2.5
            }
        },
        {
            selector: '.prerequisito-path',
            style: {
                'line-color': '#e74c3c',
                'target-arrow-color': '#e74c3c',
                'border-color': '#e74c3c',
                'border-width': 2,
                'width': 2.5
            }
        },
        {
            selector: '.libera-path',
            style: {
                'line-color': '#27ae60',
                'target-arrow-color': '#27ae60',
                'border-color': '#27ae60',
                'border-width': 2,
                'width': 2.5
            }
        },
        {
            selector: '.faded',
            style: {
                'opacity': 0.12
            }
        }
    ];

    const layoutConfig = {
        name: 'preset',
        fit: false,
        padding: 35,
        animate: false
    };

    if (window.cyInstance) {
        window.cyInstance.json({ elements: elements });
        window.cyInstance.layout(layoutConfig).run();
        ajustarCameraInicial(window.cyInstance);
    } else {
        window.cyInstance = cytoscape({
            container: container,
            elements: elements,
            style: estilo,
            layout: layoutConfig,
            minZoom: 0.15,
            maxZoom: 3,
            wheelSensitivity: 0.25
        });

        window.cyInstance.on('mouseover', 'node', e => {
            const node = e.target;
            const cy = window.cyInstance;
            cy.elements().removeClass('highlight prerequisito-path libera-path faded').addClass('faded');
            node.removeClass('faded').addClass('highlight');
            node.predecessors().removeClass('faded').addClass('prerequisito-path');
            node.successors().removeClass('faded').addClass('libera-path');

            mostrarTooltip(node, e.originalEvent);
        });

        window.cyInstance.on('mousemove', 'node', e => {
            posicionarTooltip(e.originalEvent);
        });

        window.cyInstance.on('mouseout', 'node', () => {
            window.cyInstance.elements().removeClass('highlight prerequisito-path libera-path faded');
            esconderTooltip();
        });

        window.cyInstance.on('pan zoom', () => {
            esconderTooltip();
        });

        window.cyInstance.on('tap', 'node[tipo="optativa"]', e => {
            const node = e.target;
            window.grupoSendoEditado = node.id();
            if (typeof abrirModalSelecao === 'function') abrirModalSelecao(node.id(), 0);
        });

        ajustarCameraInicial(window.cyInstance);
    }
}

function mostrarTooltip(node, originalEvent) {
    const tooltip = document.getElementById('grafo-tooltip');
    if (!tooltip) return;

    const d = node.data();
    const tipoLabel = d.tipo === 'optativa'
        ? 'Grupo Optativa'
        : d.tipo === 'escolhida'
            ? 'Optativa Escolhida'
            : 'Obrigatória';

    const creditosTexto = d.creditos !== null && d.creditos !== undefined
        ? `${d.creditos} créditos`
        : '—';

    const nivelTexto = d.nivel === 0
        ? 'Nível 0 (Sem pré-req)'
        : `Nível ${d.nivel}`;

    const prereqCodes = node.incomers('edge.prerequisito').sources().map(n => n.id());
    const prereqTexto = prereqCodes.length > 0 ? prereqCodes.join(', ') : 'Nenhum';

    const minCredHtml = d.minCred > 0
        ? `<div><span>Mín. créditos:</span> <strong>${d.minCred}</strong></div>`
        : '';

    tooltip.innerHTML = `
        <div class="grafo-tooltip-header">
            <span class="grafo-tooltip-code">${d.id}</span>
            <span class="grafo-tooltip-badge ${d.tipo === 'optativa' ? 'optativa' : ''}">${tipoLabel}</span>
        </div>
        <div class="grafo-tooltip-title">${d.fullName || d.id}</div>
        <div class="grafo-tooltip-meta">
            <div><span>Créditos:</span> <strong>${creditosTexto}</strong></div>
            <div><span>Posição:</span> <strong>${nivelTexto}</strong></div>
            <div><span>Tranca:</span> <strong>${d.trancaTotal} matéria(s)</strong></div>
            ${minCredHtml}
        </div>
        <div class="grafo-tooltip-reqs">
            <strong>Pré-requisitos:</strong> ${prereqTexto}
        </div>
    `;

    tooltip.classList.remove('escondido');
    posicionarTooltip(originalEvent);
}

function posicionarTooltip(originalEvent) {
    const tooltip = document.getElementById('grafo-tooltip');
    if (!tooltip || tooltip.classList.contains('escondido') || !originalEvent) return;

    const offset = 16;
    const rect = tooltip.getBoundingClientRect();
    let left = originalEvent.clientX + offset;
    let top = originalEvent.clientY + offset;

    if (left + rect.width > window.innerWidth - 12) {
        left = originalEvent.clientX - rect.width - offset;
    }
    if (top + rect.height > window.innerHeight - 12) {
        top = originalEvent.clientY - rect.height - offset;
    }

    tooltip.style.left = `${Math.max(12, left)}px`;
    tooltip.style.top = `${Math.max(12, top)}px`;
}

function esconderTooltip() {
    const tooltip = document.getElementById('grafo-tooltip');
    if (tooltip) tooltip.classList.add('escondido');
}
