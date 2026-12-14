// =========================================================
//  MENTOR GRADUS - ATIVIDADES.JS (localStorage + IndexedDB)
// =========================================================

const ATIV_STORAGE_KEY = 'mentorGradus_AtividadesComp';
const ATIV_META_KEY = 'mentorGradus_AtividadesMeta';
const ATIV_CURSO_KEY = 'mentorGradus_AtividadesCurso';
const ATIV_AVISO_KEY = 'mentorGradus_AtividadesAvisoFechado';
const HORAS_POR_CREDITO_ACP = 15;
const IDB_NAME = 'mentorGradus_CertificadosDB';
const IDB_STORE = 'certificados';

let atividadesLista = [];
let formacoesCache = {};

document.addEventListener('DOMContentLoaded', () => {
    carregarAtividades();
    inicializarEventosAtividades();
    carregarCursosAtividades();
    inicializarAvisoLocal();
});

function inicializarAvisoLocal() {
    const aviso = document.getElementById('ativ-aviso-local');
    const fecharBtn = document.getElementById('ativ-aviso-fechar');
    if (!aviso) return;

    if (localStorage.getItem(ATIV_AVISO_KEY) !== '1') {
        aviso.classList.remove('escondido');
    }

    fecharBtn?.addEventListener('click', () => {
        aviso.classList.add('escondido');
        localStorage.setItem(ATIV_AVISO_KEY, '1');
    });
}

function abrirBancoCertificados() {
    return new Promise((resolve, reject) => {
        if (!window.indexedDB) {
            reject(new Error('IndexedDB não suportado neste navegador.'));
            return;
        }
        const req = indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = (e) => {
            const db = e.target.result;
            if (!db.objectStoreNames.contains(IDB_STORE)) {
                db.createObjectStore(IDB_STORE, { keyPath: 'id' });
            }
        };
        req.onsuccess = (e) => resolve(e.target.result);
        req.onerror = (e) => reject(e.target.error);
    });
}

async function salvarCertificadoIDB(id, file) {
    const db = await abrirBancoCertificados();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put({
            id,
            nome: file.name,
            tipo: file.type,
            blob: file
        });
        tx.oncomplete = () => resolve();
        tx.onerror = (e) => reject(e.target.error);
    });
}

async function obterCertificadoIDB(id) {
    const db = await abrirBancoCertificados();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = (e) => reject(e.target.error);
    });
}

async function removerCertificadoIDB(id) {
    try {
        const db = await abrirBancoCertificados();
        await new Promise((resolve, reject) => {
            const tx = db.transaction(IDB_STORE, 'readwrite');
            tx.objectStore(IDB_STORE).delete(id);
            tx.oncomplete = () => resolve();
            tx.onerror = (e) => reject(e.target.error);
        });
    } catch (e) {
        console.warn('Erro ao remover certificado do IndexedDB:', e);
    }
}

function carregarAtividades() {
    try {
        const salvo = localStorage.getItem(ATIV_STORAGE_KEY);
        atividadesLista = salvo ? JSON.parse(salvo) : [];
    } catch {
        atividadesLista = [];
    }

    const metaSalva = localStorage.getItem(ATIV_META_KEY);
    const metaInput = document.getElementById('meta-horas-input');
    if (metaInput && metaSalva) {
        metaInput.value = metaSalva;
    }

    renderizarAtividades();
}

async function carregarCursosAtividades() {
    const select = document.getElementById('ativ-curso-select');
    if (!select) return;

    try {
        const resp = await fetch('/api/get-dados-formacoes');
        if (!resp.ok) throw new Error('Falha ao buscar cursos');
        formacoesCache = await resp.json();

        const nomes = Object.keys(formacoesCache).sort((a, b) => a.localeCompare(b));
        select.innerHTML = '<option value="">Selecione seu curso...</option>';
        nomes.forEach(nome => {
            const opt = document.createElement('option');
            opt.value = nome;
            opt.textContent = nome;
            select.appendChild(opt);
        });

        let cursoSalvo = localStorage.getItem(ATIV_CURSO_KEY);
        if (!cursoSalvo) {
            try {
                const estadoPlanner = JSON.parse(localStorage.getItem('mentorGradus_Estado') || '{}');
                cursoSalvo = estadoPlanner?.selecoes?.formacoes?.[0] || '';
            } catch { /* ignore */ }
        }

        if (cursoSalvo && formacoesCache[cursoSalvo]) {
            select.value = cursoSalvo;
            aplicarMetaDoCurso(cursoSalvo);
        }
    } catch (err) {
        console.error(err);
        select.innerHTML = '<option value="">Não foi possível carregar os cursos</option>';
    }
}

function aplicarMetaDoCurso(nomeCurso) {
    const infoEl = document.getElementById('ativ-curso-meta-info');
    const metaInput = document.getElementById('meta-horas-input');
    if (!nomeCurso || !formacoesCache[nomeCurso]) {
        if (infoEl) infoEl.textContent = '';
        return;
    }

    const dadosCurso = formacoesCache[nomeCurso];
    const grupos = [...(dadosCurso.eletivas || []), ...(dadosCurso.optativas || [])];
    const acp = grupos.find(g => Array.isArray(g) && typeof g[0] === 'string' && g[0].toUpperCase().startsWith('ACP'));

    if (acp && Number(acp[1]) > 0) {
        const cred = Number(acp[1]);
        const horasReq = cred * HORAS_POR_CREDITO_ACP;
        if (metaInput) {
            metaInput.value = horasReq;
            localStorage.setItem(ATIV_META_KEY, String(horasReq));
        }
        if (infoEl) infoEl.textContent = `Requisito de ${acp[0]}: ${cred} créditos (${horasReq} horas).`;
    } else {
        if (infoEl) infoEl.textContent = 'ACP não cadastrado neste curso — usando meta editável no contador.';
    }

    atualizarContadorHoras();
}

function salvarAtividadesLocal() {
    localStorage.setItem(ATIV_STORAGE_KEY, JSON.stringify(atividadesLista));
}

function inicializarEventosAtividades() {
    const form = document.getElementById('atividade-form');
    const metaInput = document.getElementById('meta-horas-input');
    const cursoSelect = document.getElementById('ativ-curso-select');

    cursoSelect?.addEventListener('change', () => {
        const curso = cursoSelect.value;
        localStorage.setItem(ATIV_CURSO_KEY, curso);
        aplicarMetaDoCurso(curso);
    });

    metaInput?.addEventListener('change', () => {
        const val = Math.max(1, parseFloat(metaInput.value) || 150);
        metaInput.value = val;
        localStorage.setItem(ATIV_META_KEY, String(val));
        atualizarContadorHoras();
    });

    form?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const tituloEl = document.getElementById('ativ-titulo');
        const horasEl = document.getElementById('ativ-horas');
        const fileEl = document.getElementById('ativ-arquivo');

        const titulo = tituloEl.value.trim();
        const horas = parseFloat(horasEl.value);
        if (!titulo || isNaN(horas) || horas <= 0) return;

        const id = 'ativ_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const arquivo = fileEl?.files?.[0] || null;

        let nomeArquivo = '';
        if (arquivo) {
            try {
                await salvarCertificadoIDB(id, arquivo);
                nomeArquivo = arquivo.name;
            } catch (err) {
                alert('Não foi possível salvar o arquivo localmente: ' + err.message);
            }
        }

        atividadesLista.unshift({
            id,
            titulo,
            horas,
            nomeArquivo,
            criadoEm: new Date().toLocaleDateString('pt-BR')
        });

        salvarAtividadesLocal();
        renderizarAtividades();
        form.reset();
    });
}

function atualizarContadorHoras() {
    const total = atividadesLista.reduce((acc, item) => acc + (Number(item.horas) || 0), 0);
    const meta = Math.max(1, parseFloat(document.getElementById('meta-horas-input')?.value || '150'));
    const pct = Math.min(100, Math.round((total / meta) * 100));

    const totalEl = document.getElementById('total-horas-val');
    const fillEl = document.getElementById('contador-progresso-fill');
    const resumoEl = document.getElementById('contador-resumo-texto');
    const badgeEl = document.getElementById('atividades-count-badge');

    const totalFmt = Number.isInteger(total) ? total : total.toFixed(1);
    if (totalEl) totalEl.textContent = totalFmt;
    if (fillEl) fillEl.style.width = `${pct}%`;
    if (resumoEl) resumoEl.textContent = `${atividadesLista.length} atividade(s) • ${pct}% da meta`;
    if (badgeEl) badgeEl.textContent = `${atividadesLista.length} ${atividadesLista.length === 1 ? 'item' : 'itens'}`;
}

function renderizarAtividades() {
    atualizarContadorHoras();

    const container = document.getElementById('atividades-lista');
    if (!container) return;

    if (atividadesLista.length === 0) {
        container.innerHTML = `<div class="ativ-empty">Nenhuma atividade lançada ainda. Adicione suas horas ao lado!</div>`;
        return;
    }

    container.innerHTML = '';
    atividadesLista.forEach(item => {
        const horasFmt = Number.isInteger(item.horas) ? item.horas : Number(item.horas).toFixed(1);
        const row = document.createElement('div');
        row.className = 'ativ-item';

        row.innerHTML = `
            <div class="ativ-item-horas">
                <strong>${horasFmt}</strong>
                <span>horas</span>
            </div>
            <div class="ativ-item-info">
                <div class="ativ-item-titulo">${item.titulo}</div>
                <div class="ativ-item-sub">
                    <span>Registrado em ${item.criadoEm || '—'}</span>
                    ${item.nomeArquivo ? `<span>• <i class="fas fa-paperclip"></i> ${item.nomeArquivo}</span>` : ''}
                </div>
            </div>
            <div class="ativ-item-actions">
                ${item.nomeArquivo ? `<button type="button" class="mini-btn btn-ver-cert" title="Abrir certificado"><i class="fas fa-file-alt"></i></button>` : ''}
                <button type="button" class="mini-btn btn-editar-horas" title="Editar horas"><i class="fas fa-pen"></i></button>
                <button type="button" class="mini-btn btn-excluir-ativ" title="Excluir"><i class="fas fa-trash"></i></button>
            </div>
        `;

        row.querySelector('.btn-ver-cert')?.addEventListener('click', async () => {
            const reg = await obterCertificadoIDB(item.id);
            if (!reg || !reg.blob) {
                alert('Arquivo não encontrado no armazenamento local deste navegador.');
                return;
            }
            const url = URL.createObjectURL(reg.blob);
            window.open(url, '_blank');
        });

        row.querySelector('.btn-editar-horas')?.addEventListener('click', () => {
            const novo = prompt(`Nova quantidade de horas recebidas para "${item.titulo}":`, item.horas);
            if (novo === null) return;
            const parsed = parseFloat(novo);
            if (isNaN(parsed) || parsed <= 0) {
                alert('Informe um número válido maior que zero.');
                return;
            }
            item.horas = parsed;
            salvarAtividadesLocal();
            renderizarAtividades();
        });

        row.querySelector('.btn-excluir-ativ')?.addEventListener('click', async () => {
            if (!confirm(`Remover "${item.titulo}" (${horasFmt} horas)?`)) return;
            atividadesLista = atividadesLista.filter(a => a.id !== item.id);
            salvarAtividadesLocal();
            await removerCertificadoIDB(item.id);
            renderizarAtividades();
        });

        container.appendChild(row);
    });
}
