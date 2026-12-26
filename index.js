const ctx = () => SillyTavern.getContext();
let dlg, list, query, tagBar, actions, timer, lastQuery, queue = [], loaded = 0;
const onlyStar = { checked: false }, onlyNew = { checked: false }, allFloors = { checked: false };
const picked = new Set(); // 勾选的分支：“楼层:序号”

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
const cache = new Map();
function info(raw) {
    let v = cache.get(raw);
    if (!v) {
        let h = 0;
        for (let k = 0; k < raw.length; k++) h = (h * 31 + raw.charCodeAt(k)) | 0;
        cache.set(raw, v = { h, text: clean(raw) });
    }
    return v;
}
const textOf = (m, i) => info(String((i === m.swipe_id ? m.mes : m.swipes[i]) ?? '')).text;

// 按“楼层 + 内容”记录，删掉别的分支后不会错位
const keyOf = (f, m, i) => `${f}:${info(String(m.swipes[i])).h}`;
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
const posOf = it => `${it.f}:${it.i}`;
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

function card(it, q) {
    const current = it.i === it.m.swipe_id && isLast(it);
    const note = notes()[it.key];
    const squash = t => t.replace(/\n\s*/g, '\n');
    const short = () => it.text.length > 200
        ? `${squash(it.text.slice(0, 100))}\n……\n${squash(it.text.slice(-80))}` : squash(it.text);
    const item = el('article', '', 'sn-item' + (current ? ' cur' : '') + (picked.has(posOf(it)) ? ' picked' : ''));

    const tick = el('button', '', 'sn-tick', () => {
        if (!picked.delete(posOf(it))) picked.add(posOf(it));
        const on = item.classList.toggle('picked');
        tick.setAttribute('aria-pressed', on);
        updateActions();
    });
    tick.setAttribute('aria-label', '选择 ' + title(it));
    tick.setAttribute('aria-pressed', picked.has(posOf(it)));

    const state = el('small', `${it.text.length} 字 · ${current ? '当前' : read()[it.key] ? '已看' : '未看'}`);
    const name = el('div', '', 'sn-name');
    name.append(el('b', (allFloors.checked ? `${it.f} 楼 ` : '') + '#' + (it.i + 1)), state);

    const head = el('header');
    head.append(tick, name,
        el('button', stars()[it.key] ? '★' : '☆', 'sn-icon', e => {
            if (stars()[it.key]) delete stars()[it.key]; else stars()[it.key] = true;
            save();
            if (onlyStar.checked) render(); else e.target.textContent = stars()[it.key] ? '★' : '☆';
        }),
        el('button', '备注', 'sn-icon', () => editNote(it)),
        el('button', isLast(it) ? '跳转' : '定位', 'sn-go', () => go(it)));

    const body = el('div', '', 'sn-text');
    let open = false;
    const draw = () => {
        body.replaceChildren();
        if (open) body.textContent = it.text;
        else if (q && it.text.toLowerCase().includes(q)) fillSnippets(body, it.text, q);
        else body.textContent = short();
    };
    draw();
    body.onclick = () => {
        open = !open;
        if (open) { markRead(it); if (!current) state.textContent = `${it.text.length} 字 · 已看`; }
        draw();
    };
    item.append(head);
    if (note) item.append(el('div', note, 'sn-note'));
    item.append(body);
    return item;
}

function render() {
    const top = list.scrollTop;
    const keep = loaded;
    const all = entries();
    const q = query.value.trim().toLowerCase();
    const tags = [...new Set(all.flatMap(it => notes()[it.key]?.match(/#[^\s#]+/g) ?? []))];
    tagBar.replaceChildren(...tags.map(t => el('button', t, 'sn-chip', () => { query.value = t; render(); })));
    const shown = all.filter(it =>
        (!q || it.text.toLowerCase().includes(q) || notes()[it.key]?.toLowerCase().includes(q))
        && (!onlyStar.checked || stars()[it.key])
        && (!onlyNew.checked || (!read()[it.key] && it.i !== it.m.swipe_id)));
    queue = shown;
    loaded = 0;
    lastQuery = q;
    list.replaceChildren();
    loadMore(Math.max(20, keep));
    if (!shown.length) list.append(el('p', '没有符合条件的分支。'));
    updateActions();
    list.scrollTop = top;
}

function loadMore(count = 20) {
    for (const it of queue.slice(loaded, loaded + count)) {
        if (allFloors.checked && it.f !== queue[loaded - 1]?.f) list.append(el('h4', `第 ${it.f} 楼`));
        list.append(card(it, lastQuery));
        loaded++;
    }
}

function showCurrent() {
    const at = queue.findIndex(it => isLast(it) && it.i === it.m.swipe_id);
    if (at < 0) return;
    if (at >= loaded) loadMore(at - loaded + 10);
    list.querySelector('.cur')?.scrollIntoView({ block: 'center' });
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

const chosenItems = () => entries(true).filter(it => picked.has(posOf(it)));

function exportPicked(ext) {
    const h = ext === 'md' ? '## ' : '';
    download(`swipes-${Date.now()}.${ext}`,
        chosenItems().map(it => `${h}${title(it)}\n${notes()[it.key] ?? ''}\n\n${it.text}`).join('\n\n----------\n\n'));
}

function starPicked() {
    for (const it of chosenItems()) stars()[it.key] = true;
    save();
    render();
}

// 合集就是给勾选的分支统一加一个 #名字
async function addToSet() {
    const c = ctx();
    const value = await c.callGenericPopup('合集名字', c.POPUP_TYPE.INPUT, '');
    const tag = typeof value === 'string' && value.replace(/[\s#]+/g, '');
    if (!tag) return;
    for (const it of chosenItems()) {
        const old = notes()[it.key] ?? '';
        if (!old.split(/\s+/).includes('#' + tag)) notes()[it.key] = `${old} #${tag}`.trim();
    }
    save();
    render();
    toastr.success(`已加入合集 #${tag}`);
}

function backup() {
    const c = ctx();
    const header = { user_name: c.name1, character_name: c.name2, chat_metadata: c.chatMetadata };
    download(`backup-${Date.now()}.jsonl`, [header, ...c.chat].map(x => JSON.stringify(x)).join('\n'));
}

// 只删除勾选的分支
async function removePicked() {
    if ($('#mes_stop').is(':visible')) return toastr.warning('正在生成，结束后再删除');
    const chatId = ctx().getCurrentChatId();
    const chosen = entries(true).filter(it => picked.has(posOf(it)) && it.i !== it.m.swipe_id);
    if (!chosen.length) return toastr.info('当前分支不能删，请勾选别的分支');
    const marked = chosen.filter(it => stars()[it.key] || notes()[it.key]).length;
    const warn = marked ? `（其中 ${marked} 个有收藏或备注）` : '';
    if (!await confirmBox(`将删除勾选的 ${chosen.length} 个分支${warn}。按确定先下载备份。`)) return;
    backup();
    if (!await confirmBox('请检查下载里有没有备份文件。确定永久删除吗？')) return;
    if (ctx().getCurrentChatId() !== chatId) return toastr.warning('聊天已切换，取消删除');
    for (const m of new Set(chosen.map(it => it.m))) {
        const gone = new Set(chosen.filter(it => it.m === m).map(it => it.i));
        const keep = m.swipes.map((_, i) => i).filter(i => !gone.has(i));
        const current = keep.indexOf(m.swipe_id);
        m.swipes = keep.map(i => m.swipes[i]);
        if (m.swipe_info) m.swipe_info = keep.map(i => m.swipe_info[i]);
        m.swipe_id = current;
    }
    picked.clear();
    dlg.close();
    await ctx().saveChat();
    await ctx().reloadCurrentChat();
    toastr.success(`已删除 ${chosen.length} 个分支`);
}

function updateActions() {
    actions.hidden = !picked.size;
    actions.querySelector('b').textContent = `已选 ${picked.size}`;
}

function chip(text, flag, after) {
    const b = el('button', text, 'sn-chip', () => {
        flag.checked = !flag.checked;
        b.setAttribute('aria-pressed', flag.checked);
        after?.();
        render();
    });
    b.dataset.filter = '1';
    b.setAttribute('aria-pressed', false);
    return b;
}

function row(cls, ...children) {
    const d = el('div', '', cls);
    d.append(...children);
    return d;
}

function build() {
    dlg = el('dialog');
    dlg.id = 'sn-dlg';
    query = el('input');
    query.type = 'search';
    query.placeholder = '搜索内容、备注或合集';
    query.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { loaded = 0; render(); list.scrollTop = 0; }, 300); };
    tagBar = row('sn-row');
    list = row('');
    list.id = 'sn-list';
    actions = row('sn-actions',
        el('b'),
        el('button', '取消选择', '', () => { picked.clear(); render(); }),
        el('button', '收藏', '', starPicked),
        el('button', '加入合集', '', addToSet),
        el('button', '导出 TXT', '', () => exportPicked('txt')),
        el('button', '导出 MD', '', () => exportPicked('md')),
        el('button', '删除', 'sn-danger', removePicked));
    dlg.append(
        row('sn-top', query, el('button', '✕', 'sn-icon', () => dlg.close())),
        row('sn-row',
            el('button', '⇤ 第一个', 'sn-chip', () => jump(0)),
            el('button', '最后一个 ⇥', 'sn-chip', () => jump(Infinity)),
            el('button', '定位当前', 'sn-chip', showCurrent)),
        row('sn-row',
            chip('收藏', onlyStar),
            chip('未看', onlyNew),
            chip('全部楼层', allFloors, () => picked.clear()),
            el('button', '全选', 'sn-chip', () => {
                const q = query.value.trim().toLowerCase();
                for (const it of entries()) {
                    if ((!q || it.text.toLowerCase().includes(q) || notes()[it.key]?.toLowerCase().includes(q))
                        && (!onlyStar.checked || stars()[it.key])
                        && (!onlyNew.checked || (!read()[it.key] && it.i !== it.m.swipe_id))) picked.add(posOf(it));
                }
                render();
            })),
        tagBar, list, actions);
    list.onscroll = () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 600) loadMore(); };
    document.body.append(dlg);
}

function openPanel() {
    query.value = '';
    picked.clear();
    onlyStar.checked = onlyNew.checked = allFloors.checked = false;
    dlg.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', false));
    dlg.showModal();
    loaded = 0;
    render();
    showCurrent();
}

jQuery(() => {
    build();
    const item = el('div', '', 'list-group-item flex-container flexGap5 interactable', openPanel);
    item.tabIndex = 0;
    item.append(el('i', '', 'fa-solid fa-list'), el('span', '分支速览'));
    document.getElementById('extensionsMenu').append(item);
});
