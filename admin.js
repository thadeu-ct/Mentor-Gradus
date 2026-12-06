// =========================================================
//  MENTOR GRADUS - ADMIN.JS (Painel Resumo dos Cursos)
// =========================================================

const ADMIN_SESSION_KEY = 'mentorGradus_AdminAuth';
const ADMIN_DEFAULT_PASS = 'gradus-admin';

const adminState = {
    tab: 'formacoes', // formacoes | dominios | materias | importar
    editMode: false,
    gravavel: false,
    search: '',
    statusFilter: 'todos',
    dados: {
        formacoes: {},
        dominios: {},
        optativas: {},
        materias: []
    }
};

document.addEventListener('DOMContentLoaded', () => {
    inicializarLoginAdmin();
    inicializarControlesAdmin();
});

function inicializarLoginAdmin() {
    const gate = document.getElementById('admin-login-gate');
    const dash = document.getElementById('admin-dashboard');
    const form = document.getElementById('admin-login-form');
    const erroEl = document.getElementById('admin-login-erro');
    const logoutBtn = document.getElementById('admin-logout-btn');

    const autenticado = sessionStorage.getItem(ADMIN_SESSION_KEY) === '1';
    if (autenticado) {
        gate?.classList.add('escondido');
        dash?.classList.remove('escondido');
        carregarResumoAdmin();
    }

    form?.addEventListener('submit', (e) => {
        e.preventDefault();
        const senha = document.getElementById('admin-password-input')?.value || '';
        if (senha === ADMIN_DEFAULT_PASS) {
            sessionStorage.setItem(ADMIN_SESSION_KEY, '1');
            if (erroEl) erroEl.textContent = '';
            gate?.classList.add('escondido');
            dash?.classList.remove('escondido');
            carregarResumoAdmin();
        } else if (erroEl) {
            erroEl.textContent = 'Senha incorreta.';
        }
    });

    logoutBtn?.addEventListener('click', () => {
        sessionStorage.removeItem(ADMIN_SESSION_KEY);
        dash?.classList.add('escondido');
        gate?.classList.remove('escondido');
    });
}

function inicializarControlesAdmin() {
    document.querySelectorAll('.admin-tab').forEach(btn => {
        btn.addEventListener('click', () => {
            document.querySelectorAll('.admin-tab').forEach(b => b.classList.remove('active'));
            btn.classList.add('active');
            adminState.tab = btn.dataset.tab;
            atualizarCabecalhoAba();
            renderizarConteudoAdmin();
        });
    });

    const editToggle = document.getElementById('admin-edit-mode');
    editToggle?.addEventListener('change', (e) => {
        adminState.editMode = e.target.checked;
        renderizarConteudoAdmin();
    });

    document.getElementById('admin-search-input')?.addEventListener('input', (e) => {
        adminState.search = e.target.value.trim().toLowerCase();
        renderizarConteudoAdmin();
    });

    document.getElementById('admin-status-filter')?.addEventListener('change', (e) => {
        adminState.statusFilter = e.target.value;
        renderizarConteudoAdmin();
    });

    document.getElementById('admin-new-btn')?.addEventListener('click', () => {
        if (!garantirModoEdicao()) return;
        if (adminState.tab === 'formacoes') abrirModalEscopo('formacao', null);
        else if (adminState.tab === 'dominios') abrirModalEscopo('dominio', null);
        else if (adminState.tab === 'materias') abrirModalMateria(null);
    });

    document.getElementById('import-run-btn')?.addEventListener('click', executarImportacaoCurriculo);

    document.getElementById('admin-modal-close')?.addEventListener('click', fecharModalAdmin);
    document.getElementById('admin-modal-backdrop')?.addEventListener('click', fecharModalAdmin);

    atualizarCabecalhoAba();
}

function garantirModoEdicao() {
    if (!adminState.gravavel) {
        alert('Edição no SQLite só funciona rodando localmente no seu PC (no Vercel o disco é somente leitura).');
        return false;
    }
    if (!adminState.editMode) {
        adminState.editMode = true;
        const toggle = document.getElementById('admin-edit-mode');
        if (toggle) toggle.checked = true;
        renderizarConteudoAdmin();
    }
    return true;
}

async function carregarResumoAdmin() {
    try {
        const resp = await fetch('/api/admin/resumo');
        const dados = await resp.json();
        if (!resp.ok) throw new Error(dados.erro || 'Erro ao carregar resumo');

        adminState.gravavel = Boolean(dados.gravavel);
        adminState.dados = {
            formacoes: dados.formacoes || {},
            dominios: dados.dominios || {},
            optativas: dados.optativas || {},
            materias: dados.materias || []
        };

        const badge = document.getElementById('admin-env-badge');
        if (badge) {
            badge.textContent = adminState.gravavel ? 'Local • SQLite gravável' : 'Preview • Somente leitura';
            badge.className = `admin-env-badge ${adminState.gravavel ? 'writable' : 'readonly'}`;
        }

        renderizarConteudoAdmin();
    } catch (err) {
        console.error(err);
        const grid = document.getElementById('admin-cards-grid');
        if (grid) {
            grid.innerHTML = `<div class="admin-empty">Erro ao conectar na API (/api/admin/resumo): ${err.message}</div>`;
        }
    }
}

function atualizarCabecalhoAba() {
    const titleEl = document.getElementById('admin-section-title');
    const newBtn = document.getElementById('admin-new-btn');
    const newLbl = document.getElementById('admin-new-btn-label');
    const statusSelect = document.getElementById('admin-status-filter');
    const searchBox = document.querySelector('.admin-search-box');

    const mapTitulos = {
        formacoes: 'Resumo dos cursos',
        dominios: 'Domínios adicionais',
        materias: 'Catálogo de matérias',
        importar: 'Importar currículo via PUC-Rio'
    };
    if (titleEl) titleEl.textContent = mapTitulos[adminState.tab] || 'Painel';

    const ehImport = adminState.tab === 'importar';
    if (newBtn) newBtn.style.display = ehImport ? 'none' : 'inline-flex';
    if (searchBox) searchBox.style.display = ehImport ? 'none' : 'flex';
    if (statusSelect) statusSelect.style.display = adminState.tab === 'materias' ? 'inline-block' : 'none';

    if (newLbl) {
        if (adminState.tab === 'formacoes') newLbl.textContent = 'Novo Curso';
        else if (adminState.tab === 'dominios') newLbl.textContent = 'Novo Domínio';
        else if (adminState.tab === 'materias') newLbl.textContent = 'Nova Matéria';
    }
}

function renderizarConteudoAdmin() {
    const grid = document.getElementById('admin-cards-grid');
    const importPanel = document.getElementById('admin-import-panel');
    if (!grid || !importPanel) return;

    if (adminState.tab === 'importar') {
        grid.classList.add('escondido');
        importPanel.classList.remove('escondido');
        return;
    }

    importPanel.classList.add('escondido');
    grid.classList.remove('escondido');

    if (adminState.tab === 'formacoes') {
        renderizarCardsEscopo(grid, adminState.dados.formacoes, 'formacao');
    } else if (adminState.tab === 'dominios') {
        renderizarCardsEscopo(grid, adminState.dados.dominios, 'dominio');
    } else if (adminState.tab === 'materias') {
        renderizarCardsMaterias(grid);
    }
}

function renderizarCardsEscopo(grid, mapa, tipo) {
    const nomes = Object.keys(mapa).filter(n => n.toLowerCase().includes(adminState.search));
    if (nomes.length === 0) {
        grid.innerHTML = `<div class="admin-empty">Nenhum registro encontrado.</div>`;
        return;
    }

    const temas = ['theme-teal', 'theme-blue', 'theme-indigo', 'theme-emerald', 'theme-amber'];
    grid.innerHTML = '';

    nomes.forEach((nome, idx) => {
        const info = mapa[nome] || {};
        const qtdObrig = (info['obrigatórias'] || []).length;
        const qtdGrupos = (info.optativas || []).length + (info.eletivas || []).length;
        const qtdEnfases = info.enfase ? Object.keys(info.enfase).length : 0;
        const tema = temas[idx % temas.length];

        const card = document.createElement('div');
        card.className = 'course-card';
        card.innerHTML = `
            <div class="course-card-banner ${tema}"></div>
            <div class="course-card-body">
                <div class="course-card-top">
                    <h3 class="course-card-title">${nome}</h3>
                    <button type="button" class="course-card-menu" title="Abrir / Editar">
                        <i class="fas fa-ellipsis-v"></i>
                    </button>
                </div>
                <p class="course-card-sub">
                    ${qtdObrig} obrigatórias • ${qtdGrupos} grupos optativas/eletivas
                    ${qtdEnfases > 0 ? `• ${qtdEnfases} ênfases` : ''}
                </p>
                <div class="course-card-footer">
                    <span class="course-card-badge">${tipo === 'formacao' ? 'Formação' : 'Domínio Adicional'}</span>
                    ${adminState.editMode ? '<span class="course-card-edit-hint"><i class="fas fa-pen"></i> Editar</span>' : ''}
                </div>
            </div>
        `;
        card.addEventListener('click', () => abrirModalEscopo(tipo, nome));
        grid.appendChild(card);
    });
}

function renderizarCardsMaterias(grid) {
    const lista = adminState.dados.materias.filter(m => {
        const ativa = m.ativa !== false;
        if (adminState.statusFilter === 'ativas' && !ativa) return false;
        if (adminState.statusFilter === 'legadas' && ativa) return false;
        if (!adminState.search) return true;
        return m.codigo.toLowerCase().includes(adminState.search) ||
               (m.nome || '').toLowerCase().includes(adminState.search);
    });

    if (lista.length === 0) {
        grid.innerHTML = `<div class="admin-empty">Nenhuma matéria encontrada para esse filtro.</div>`;
        return;
    }

    const wrapper = document.createElement('div');
    wrapper.className = 'admin-table-wrapper';

    const tabela = document.createElement('table');
    tabela.className = 'admin-materias-table';
    tabela.innerHTML = `
        <thead>
            <tr>
                <th style="width: 72px; text-align: center;">Ativa</th>
                <th style="width: 110px;">Código</th>
                <th>Nome da Disciplina</th>
                <th style="width: 85px; text-align: center;">Créditos</th>
                <th>Pré-requisitos</th>
                <th style="width: 90px; text-align: right;">Ações</th>
            </tr>
        </thead>
        <tbody></tbody>
    `;

    const tbody = tabela.querySelector('tbody');

    lista.forEach(mat => {
        const ativa = mat.ativa !== false;
        const prereqsTxt = (mat.prereqs || [[]])
            .filter(g => g && g.length > 0)
            .map(g => g.join(' ou '))
            .join(' | ') || '—';

        const tr = document.createElement('tr');
        if (!ativa) tr.classList.add('is-legacy');

        tr.innerHTML = `
            <td style="text-align: center;">
                <input type="checkbox" class="mat-ativa-check" ${ativa ? 'checked' : ''} ${adminState.editMode && adminState.gravavel ? '' : 'disabled'} title="${ativa ? 'Ativa (desmarque para legada)' : 'Legada (marque para ativar)'}">
            </td>
            <td class="mat-code-cell">${mat.codigo}</td>
            <td class="mat-name-cell">${mat.nome || ''}</td>
            <td style="text-align: center;">${mat.creditos ?? 0}</td>
            <td class="mat-prereq-cell">${prereqsTxt}</td>
            <td style="text-align: right;">
                <button type="button" class="mini-btn btn-edit" ${adminState.editMode ? '' : 'disabled'}>
                    <i class="fas fa-pen"></i> Editar
                </button>
            </td>
        `;

        const check = tr.querySelector('.mat-ativa-check');
        check?.addEventListener('change', async (e) => {
            e.target.disabled = true;
            await alternarLegada(mat.codigo, e.target.checked);
        });

        tr.querySelector('.btn-edit')?.addEventListener('click', () => {
            abrirModalMateria(mat);
        });

        tbody.appendChild(tr);
    });

    wrapper.appendChild(tabela);
    grid.innerHTML = '';
    grid.appendChild(wrapper);
}

async function alternarLegada(codigo, novaAtiva) {
    if (!adminState.gravavel) {
        alert('Edição só disponível localmente.');
        return;
    }
    const resp = await fetch(`/api/admin/materia/${encodeURIComponent(codigo)}/legada`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ativa: novaAtiva })
    });
    const res = await resp.json();
    if (!resp.ok) {
        alert(res.erro || 'Erro ao atualizar matéria');
        return;
    }
    await carregarResumoAdmin();
}

function abrirModalEscopo(tipo, nomeExistente) {
    const info = nomeExistente
        ? (tipo === 'formacao' ? adminState.dados.formacoes[nomeExistente] : adminState.dados.dominios[nomeExistente])
        : { 'obrigatórias': [], optativas: [], eletivas: [] };

    const obrigStr = (info?.['obrigatórias'] || []).join(', ');
    const optStr = (info?.optativas || []).map(g => `${g[0]}:${g[1]}`).join(', ');
    const eleStr = (info?.eletivas || []).map(g => `${g[0]}:${g[1]}`).join(', ');

    const body = document.getElementById('admin-modal-body');
    document.getElementById('admin-modal-title').textContent = nomeExistente ? `Editar ${nomeExistente}` : (tipo === 'formacao' ? 'Novo Curso / Formação' : 'Novo Domínio Adicional');

    body.innerHTML = `
        <form id="form-escopo" class="admin-modal-form">
            <div class="admin-form-group">
                <label>Nome</label>
                <input type="text" id="escopo-nome" value="${nomeExistente || ''}" ${nomeExistente ? 'readonly' : ''} required>
            </div>
            <div class="admin-form-group">
                <label>Matérias Obrigatórias (códigos separados por vírgula)</label>
                <textarea id="escopo-obrig" rows="4">${obrigStr}</textarea>
            </div>
            <div class="admin-form-group">
                <label>Grupos de Optativas (formato CODIGO:CREDITOS, separados por vírgula)</label>
                <input type="text" id="escopo-opt" value="${optStr}" placeholder="Ex: INF0303:4, CRE0712:4">
            </div>
            <div class="admin-form-group">
                <label>Grupos de Eletivas (formato CODIGO:CREDITOS, separados por vírgula)</label>
                <input type="text" id="escopo-ele" value="${eleStr}" placeholder="Ex: ELL0900:6, ELO0900:8">
            </div>
            <button type="submit" class="admin-primary-btn" ${adminState.gravavel ? '' : 'disabled'}>
                <i class="fas fa-save"></i> Salvar no SQLite
            </button>
        </form>
    `;

    document.getElementById('form-escopo')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const parseGrupos = (txt) => txt.split(',')
            .map(s => s.trim())
            .filter(Boolean)
            .map(s => {
                const [c, cr] = s.split(':');
                return [c.trim().toUpperCase(), parseInt(cr || '0', 10) || 0];
            });

        const payload = {
            tipo,
            nome: document.getElementById('escopo-nome').value.trim(),
            obrigatorias: document.getElementById('escopo-obrig').value.split(',').map(s => s.trim().toUpperCase()).filter(Boolean),
            optativas: parseGrupos(document.getElementById('escopo-opt').value),
            eletivas: parseGrupos(document.getElementById('escopo-ele').value)
        };

        const resp = await fetch('/api/admin/escopo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const res = await resp.json();
        if (!resp.ok) {
            alert(res.erro || 'Erro ao salvar');
            return;
        }
        fecharModalAdmin();
        await carregarResumoAdmin();
    });

    abrirModalAdmin();
}

function abrirModalMateria(mat) {
    const ehNova = !mat;
    const prereqsStr = mat && mat.prereqs
        ? mat.prereqs.filter(g => g && g.length).map(g => g.join(', ')).join(' | ')
        : '';

    document.getElementById('admin-modal-title').textContent = ehNova ? 'Nova Matéria' : `Editar ${mat.codigo}`;
    const body = document.getElementById('admin-modal-body');

    body.innerHTML = `
        <form id="form-materia" class="admin-modal-form">
            <div class="admin-form-row">
                <div class="admin-form-group" style="flex:1;">
                    <label>Código</label>
                    <input type="text" id="mat-codigo" value="${mat?.codigo || ''}" ${ehNova ? '' : 'readonly'} required placeholder="Ex: ENG4420">
                </div>
                <button type="button" id="btn-buscar-puc" class="admin-secondary-btn" style="align-self:flex-end;">
                    <i class="fas fa-search"></i> Buscar na PUC-Rio
                </button>
            </div>
            <div class="admin-form-group">
                <label>Nome</label>
                <input type="text" id="mat-nome" value="${mat?.nome || ''}" required>
            </div>
            <div class="admin-form-row">
                <div class="admin-form-group" style="flex:1;">
                    <label>Créditos</label>
                    <input type="number" id="mat-cred" value="${mat?.creditos ?? 4}" min="0">
                </div>
                <div class="admin-form-group" style="flex:1;">
                    <label>Mín. Créditos</label>
                    <input type="number" id="mat-min-cred" value="${mat?.['min-cred'] ?? 0}" min="0">
                </div>
            </div>
            <div class="admin-form-group">
                <label>Pré-requisitos (grupos OU separados por "|", itens E por ",")</label>
                <input type="text" id="mat-prereqs" value="${prereqsStr}" placeholder="Ex: MAT4161 | INF1037, INF1009">
            </div>
            <label class="admin-checkbox-row">
                <input type="checkbox" id="mat-ativa" ${mat?.ativa !== false ? 'checked' : ''}>
                <span>Matéria Ativa (desmarque para marcar como <strong>Legada</strong>)</span>
            </label>
            <button type="submit" class="admin-primary-btn" ${adminState.gravavel ? '' : 'disabled'}>
                <i class="fas fa-save"></i> Salvar Matéria no SQLite
            </button>
        </form>
    `;

    document.getElementById('btn-buscar-puc')?.addEventListener('click', async () => {
        const cod = document.getElementById('mat-codigo').value.trim().toUpperCase();
        if (!cod) return;
        const resp = await fetch(`/api/admin/buscar-puc/${encodeURIComponent(cod)}`);
        const info = await resp.json();
        if (!resp.ok) {
            alert(info.erro || 'Não foi possível buscar na PUC-Rio');
            return;
        }
        if (info.nome) document.getElementById('mat-nome').value = info.nome;
        if (info.creditos) document.getElementById('mat-cred').value = info.creditos;
        if (info.prereqs) {
            document.getElementById('mat-prereqs').value = info.prereqs
                .filter(g => g && g.length)
                .map(g => g.join(', '))
                .join(' | ');
        }
    });

    document.getElementById('form-materia')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const rawPrereqs = document.getElementById('mat-prereqs').value.trim();
        const prereqs = rawPrereqs
            ? rawPrereqs.split('|').map(g => g.split(',').map(c => c.trim().toUpperCase()).filter(Boolean)).filter(g => g.length)
            : [[]];

        const payload = {
            codigo: document.getElementById('mat-codigo').value.trim().toUpperCase(),
            nome: document.getElementById('mat-nome').value.trim(),
            creditos: parseInt(document.getElementById('mat-cred').value || '0', 10),
            'min-cred': parseInt(document.getElementById('mat-min-cred').value || '0', 10),
            ativa: document.getElementById('mat-ativa').checked,
            prereqs: prereqs.length ? prereqs : [[]]
        };

        const resp = await fetch('/api/admin/materia', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const res = await resp.json();
        if (!resp.ok) {
            alert(res.erro || 'Erro ao salvar matéria');
            return;
        }
        fecharModalAdmin();
        await carregarResumoAdmin();
    });

    abrirModalAdmin();
}

async function executarImportacaoCurriculo() {
    if (!garantirModoEdicao()) return;
    const nome = document.getElementById('import-formacao-nome')?.value.trim();
    const texto = document.getElementById('import-curriculo-texto')?.value || '';
    const box = document.getElementById('import-result-box');
    const btn = document.getElementById('import-run-btn');

    if (!nome || !texto.trim()) {
        alert('Informe o nome da formação e cole o texto do currículo.');
        return;
    }

    if (btn) btn.disabled = true;
    try {
        const resp = await fetch('/api/admin/importar-curriculo', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ nome_formacao: nome, texto_curriculo: texto })
        });
        const res = await resp.json();
        if (!resp.ok) throw new Error(res.erro || 'Erro na importação');

        if (box) {
            box.textContent = JSON.stringify(res.resumo, null, 2);
            box.classList.remove('escondido');
        }
        await carregarResumoAdmin();
    } catch (err) {
        alert(err.message);
    } finally {
        if (btn) btn.disabled = false;
    }
}

function abrirModalAdmin() {
    document.getElementById('admin-modal-backdrop')?.classList.remove('escondido');
    document.getElementById('admin-modal')?.classList.remove('escondido');
}

function fecharModalAdmin() {
    document.getElementById('admin-modal-backdrop')?.classList.add('escondido');
    document.getElementById('admin-modal')?.classList.add('escondido');
}
