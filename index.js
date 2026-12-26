const ctx = () => SillyTavern.getContext();
let dlg, list, query, onlyStar, onlyNew, allFloors, tagBar, picked = [];

// 只有最后一条消息可以切换分支
function target() {
    const chat = ctx().chat;
    const id = chat.length - 1;
    const msg = chat[id];
    return msg?.swipes?.length ? { id, msg } : null;
}
const clean = s => String(s ?? '')
    .replace(/<(think|thinking)>[\s\S]*?<\/\1>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, '')
    .trim();
const textOf = (m, i) => clean(i === m.swipe_id ? m.mes : m.swipes[i]);

// 按“楼层 + 内容”记录，删掉别的分支后不会错位
function keyOf(f, m, i) {
    let h = 0;
    for (const c of String(m.swipes[i])) h = (h * 31 + c.charCodeAt(0)) | 0;
    return `${f}:${h}`;
}
const store = name => (ctx().chatMetadata[name] ??= {});
const stars = () => store('swipeNavStars');
const notes = () => store('swipeNavNotes');
const read = () => store('swipeNavRead');
const save = () => ctx().saveMetadataDebounced();
const markRead = it => { read()[it.key] = true; save(); };

// 当前范围内的全部分支：默认只看最后一楼
function entries(all = allFloors.checked) {
    const chat = ctx().chat;
    const floors = all ? chat.map((_, f) => f) : [chat.length - 1];
    return floors.flatMap(f => {
        const m = chat[f];
        if (!(m?.swipes?.length > (all ? 1 : 0))) return [];
        return m.swipes.map((_, i) => ({ f, m, i, key: keyOf(f, m, i), text: textOf(m, i) }));
    });
}
const title = it => `${it.f} 楼 #${it.i + 1}`;
const isLast = it => it.f === ctx().chat.length - 1;

async function confirmBox(text) {
    const c = ctx();
    return await c.callGenericPopup(text, c.POPUP_TYPE.CONFIRM) === c.POPUP_RESULT.AFFIRMATIVE;
}

async function jump(i) {
    const t = target();
    if (!t) return;
    i = Math.max(0, Math.min(i, t.msg.swipes.length - 1)); // 绝不越界，避免触发生成
    const cur = t.msg.swipe_id;
    dlg.close();
    if (i === cur) return;
    const c = ctx();
    try {
        if (!c.swipe?.to) throw new Error('当前酒馆版本太旧，请更新到最新版');
        await c.swipe.to(null, i > cur ? 'right' : 'left', { forceSwipeId: i, forceMesId: t.id });
        if (t.msg.swipe_id !== i) toastr.warning('没有跳转成功（可能正在生成中）');
    } catch (e) {
        console.error('[swipe-nav]', e);
        toastr.error(e.message);
    }
}

function el(tag, text, cls, click) {
    const e = document.createElement(tag);
    if (text) e.textContent = text;
    if (cls) e.className = cls;
    if (click) e.onclick = click;
    return e;
}

async function go(it) {
    markRead(it);
    if (isLast(it)) return jump(it.i);
    dlg.close();
    await ctx().executeSlashCommandsWithOptions(`/chat-jump ${it.f}`);
    toastr.info(`这是旧楼层，只能定位到 ${it.f} 楼，不能切换分支`);
}

// 搜索结果：最多 3 段匹配片段，关键词高亮
function fillSnippets(box, text, q) {
    const low = text.toLowerCase();
    let at = low.indexOf(q), n = 0;
    while (at >= 0 && n++ < 3) {
        const end = at + q.length;
        box.append('…' + text.slice(Math.max(0, at - 30), at), el('mark', text.slice(at, end)),
            text.slice(end, end + 60) + '…\n');
        at = low.indexOf(q, end + 60);
    }
}

async function editNote(it) {
    const c = ctx();
    const value = await c.callGenericPopup('备注（用 #标签 分类，例如：#好结局 这个结局好）',
        c.POPUP_TYPE.INPUT, notes()[it.key] ?? '');
    if (typeof value !== 'string') return; // 按了取消
    if (value.trim()) notes()[it.key] = value.trim(); else delete notes()[it.key];
    save();
    render();
}

function compare() {
    list.replaceChildren(el('button', '← 返回列表', 'sn-back', () => { picked = []; render(); }));
    const grid = el('div', '', 'sn-compare');
    for (const it of picked) {
        markRead(it);
        const col = el('div');
        col.append(el('b', title(it)), el('button', isLast(it) ? '跳转' : '定位', '', () => go(it)),
            el('div', it.text, 'sn-text'));
        grid.append(col);
    }
    list.append(grid);
}

function card(it, q) {
    const current = it.i === it.m.swipe_id;
    const note = notes()[it.key];
    const short = it.text.length > 200 ? `${it.text.slice(0, 100)}\n……\n${it.text.slice(-80)}` : it.text;
    const body = el('div', '', 'sn-text');
    let open = false;
    const draw = () => {
        body.replaceChildren();
        if (open) body.textContent = it.text;
        else if (q && it.text.toLowerCase().includes(q)) fillSnippets(body, it.text, q);
        else body.textContent = short;
    };
    draw();
    const state = el('small', current ? '当前' : read()[it.key] ? '已看' : '未看');
    body.onclick = () => {
        open = !open;
        if (open) { markRead(it); if (!current) state.textContent = '已看'; }
        draw();
    };
    const head = el('div', '', 'sn-head');
    head.append(el('b', `${title(it)}　${it.text.length} 字`), state,
        el('button', stars()[it.key] ? '★' : '☆', '', () => {
            if (stars()[it.key]) delete stars()[it.key]; else stars()[it.key] = true;
            save();
            render();
        }),
        el('button', '备注', '', () => editNote(it)),
        el('button', picked.some(p => p.f === it.f && p.i === it.i) ? '已选' : '对比', '', () => {
            const at = picked.findIndex(p => p.f === it.f && p.i === it.i);
            if (at >= 0) picked.splice(at, 1); else picked.push(it);
            if (picked.length === 2) compare(); else render();
        }),
        el('button', isLast(it) ? '跳转' : '定位', '', () => go(it)));
    const item = el('div', '', current && isLast(it) ? 'sn-item cur' : 'sn-item');
    item.append(head);
    if (note) item.append(el('div', '📝 ' + note, 'sn-note'));
    item.append(body);
    return item;
}

function render() {
    const top = list.scrollTop;
    const all = entries();
    const q = query.value.trim().toLowerCase();
    const tags = [...new Set(all.flatMap(it => notes()[it.key]?.match(/#[^\s#]+/g) ?? []))];
    tagBar.replaceChildren(...tags.map(t => el('button', t, '', () => { query.value = t; render(); })));
    const shown = all.filter(it =>
        (!q || it.text.toLowerCase().includes(q) || notes()[it.key]?.toLowerCase().includes(q))
        && (!onlyStar.checked || stars()[it.key])
        && (!onlyNew.checked || (!read()[it.key] && it.i !== it.m.swipe_id)));
    list.replaceChildren(...shown.map(it => card(it, q)));
    if (!shown.length) list.append(el('p', '没有符合条件的分支。'));
    list.scrollTop = top;
}

function download(name, content) {
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([content], { type: 'text/plain;charset=utf-8' }));
    a.download = name;
    dlg.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}

function exportKept(ext) {
    const kept = entries().filter(it => stars()[it.key] || notes()[it.key]);
    if (!kept.length) return toastr.warning('先收藏或备注几个分支，再导出');
    const h = ext === 'md' ? '## ' : '';
    download(`swipes-${Date.now()}.${ext}`,
        kept.map(it => `${h}${title(it)}\n${notes()[it.key] ?? ''}\n\n${it.text}`).join('\n\n----------\n\n'));
}

function backup() {
    const c = ctx();
    const header = { user_name: c.name1, character_name: c.name2, chat_metadata: c.chatMetadata };
    download(`backup-${Date.now()}.jsonl`, [header, ...c.chat].map(x => JSON.stringify(x)).join('\n'));
}

// 删除没收藏、没备注、且不是当前的分支。没有任何标记的楼层整层跳过
async function clean_up() {
    if ($('#mes_stop').is(':visible')) return toastr.warning('正在生成，结束后再清理');
    const floors = new Map();
    for (const it of entries()) {
        if (!floors.has(it.m)) floors.set(it.m, []);
        floors.get(it.m).push(it);
    }
    const plan = [];
    for (const [m, items] of floors) {
        const marked = it => stars()[it.key] || notes()[it.key];
        if (!items.some(marked)) continue;
        const keep = items.filter(it => marked(it) || it.i === m.swipe_id).map(it => it.i);
        if (keep.length < items.length) plan.push({ m, keep, n: items.length - keep.length });
    }
    const total = plan.reduce((sum, p) => sum + p.n, 0);
    if (!total) return toastr.info('没有可删除的分支（至少先收藏或备注一个）');
    const chatId = ctx().getCurrentChatId();
    if (!await confirmBox(`将删除 ${plan.length} 个楼层的 ${total} 个分支。按确定先下载备份。`)) return;
    backup();
    if (!await confirmBox(`请检查下载里有没有备份文件。确定永久删除这 ${total} 个分支吗？`)) return;
    if (ctx().getCurrentChatId() !== chatId) return toastr.warning('聊天已切换，取消删除');
    for (const { m, keep } of plan) {
        const current = keep.indexOf(m.swipe_id);
        m.swipes = keep.map(i => m.swipes[i]);
        if (m.swipe_info) m.swipe_info = keep.map(i => m.swipe_info[i]);
        m.swipe_id = current;
    }
    dlg.close();
    await ctx().saveChat();
    await ctx().reloadCurrentChat();
    toastr.success(`已删除 ${total} 个分支`);
}

function check(text) {
    const box = el('input');
    box.type = 'checkbox';
    box.onchange = () => { picked = []; render(); };
    const label = el('label', text);
    label.prepend(box);
    return [box, label];
}

function build() {
    dlg = el('dialog');
    dlg.id = 'sn-dlg';
    const nav = el('div', '', 'sn-bar');
    nav.append(
        el('button', '⏮ 第一个', '', () => jump(0)),
        el('button', '最后一个 ⏭', '', () => jump(Infinity)),
        el('button', '定位当前', '', () => list.querySelector('.cur')?.scrollIntoView({ block: 'center' })),
        el('button', '关闭', '', () => dlg.close()),
    );
    const find = el('div', '', 'sn-bar');
    query = el('input');
    query.type = 'search';
    query.placeholder = '搜索内容、备注或 #标签';
    query.oninput = () => { picked = []; render(); };
    const [a, aLabel] = check('只看收藏');
    const [b, bLabel] = check('只看未看');
    const [c, cLabel] = check('全部楼层');
    onlyStar = a; onlyNew = b; allFloors = c;
    find.append(query, aLabel, bLabel, cLabel);
    tagBar = el('div', '', 'sn-bar');
    list = el('div');
    list.id = 'sn-list';
    const tools = el('div', '', 'sn-bar');
    tools.append(
        el('button', '导出 TXT', '', () => exportKept('txt')),
        el('button', '导出 MD', '', () => exportKept('md')),
        el('button', '清理未收藏', '', clean_up),
    );
    dlg.append(nav, find, tagBar, list, tools);
    document.body.append(dlg);
}

function openPanel() {
    query.value = '';
    picked = [];
    onlyStar.checked = onlyNew.checked = allFloors.checked = false;
    dlg.showModal();
    render();
    list.querySelector('.cur')?.scrollIntoView({ block: 'center' });
}

jQuery(() => {
    build();
    const item = el('div', '', 'list-group-item flex-container flexGap5 interactable', openPanel);
    item.tabIndex = 0;
    item.append(el('i', '', 'fa-solid fa-list'), el('span', '分支速览'));
    document.getElementById('extensionsMenu').append(item);
});
