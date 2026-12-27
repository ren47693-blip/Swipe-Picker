const ctx = () => SillyTavern.getContext();
let filterRow, activeTag = '', setBar, searchRow, allBtn, dlg, list, query, tagBar, actions, timer, lastQuery, queue = [], loaded = 0;
const onlyStar = { checked: false }, onlyNew = { checked: false }, onlyTrash = { checked: false }, onlyGlobal = { checked: false }, allFloors = { checked: false };
const picked = new Set(); // 勾选的分支：“楼层:序号”

// “#9”“#九”按序号查找，其他输入一律搜内容
function numberOf(q) {
    const m = q.match(/^[#＃]\s*([0-9]+|[零一二两三四五六七八九十百]+)$/); // 只有带 # 才按序号找
    if (!m) return 0;
    if (/\d/.test(m[1])) return Number(m[1]);
    const d = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
    let total = 0, n = 0;
    for (const c of m[1]) {
        if (c === '十' || c === '百') { total += (n || 1) * (c === '十' ? 10 : 100); n = 0; }
        else n = d[c];
    }
    return total + n;
}
const matches = (it, q) => !q || (numberOf(q) ? it.i + 1 === numberOf(q)
    : it.text.toLowerCase().includes(q) || Boolean(notes()[it.key]?.toLowerCase().includes(q)));

const tagsOf = note => note?.match(/#[^\s#]+/g) ?? [];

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
// 按分支的生成时间认分支，改正文不会丢记录
function stampOf(m, i) {
    const s = m.swipe_info?.[i] ?? {};
    const raw = s.gen_started || s.send_date || (i === m.swipe_id ? m.gen_started || m.send_date : '');
    if (!raw) return '';
    const t = new Date(raw).getTime();
    return String(Number.isNaN(t) ? raw : t);
}

function keyOf(f, m, i) {
    const old = `${f}:${info(String(m.swipes[i])).h}`; // 旧版按内容记录
    const stamp = stampOf(m, i);
    // 没有时间或时间重复（比如多个开场白）时，只能继续按内容认
    if (!stamp || m.swipes.some((_, k) => k !== i && stampOf(m, k) === stamp)) return old;
    const key = `${f}:t${stamp}`;
    // 把旧记录搬到新钥匙上
    let moved = false;
    for (const box of [stars(), notes(), read()]) {
        if (old in box) { box[key] ??= box[old]; delete box[old]; moved = true; }
    }
    if (moved) save();
    return key;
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
    if (i === cur) { dlg.close(); return true; }
    if (!await confirmBox(`确定跳转到第 ${i + 1} 个分支吗？`)) return;
    dlg.close();
    const c = ctx();
    try {
        if (!c.swipe?.to) throw new Error('当前酒馆版本太旧，请更新到最新版');
        await c.swipe.to(null, i > cur ? 'right' : 'left', { forceSwipeId: i, forceMesId: t.id });
        if (t.msg.swipe_id === i) return true;
        toastr.warning('没有跳转成功（可能正在生成中）');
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
    const q = lastQuery;
    if (isLast(it)) {
        if (await jump(it.i)) findInChat(it.f, q);
        return;
    }
    markRead(it);
    if (!await confirmBox(`确定定位到 ${it.f} 楼吗？`)) return;
    dlg.close();
    await ctx().executeSlashCommandsWithOptions(`/chat-jump ${it.f}`);
    findInChat(it.f, q);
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
    name.append(el('b', (allFloors.checked || activeTag ? `${it.f} 楼 ` : '') + '#' + (it.i + 1)), state);

    const head = el('div', '', 'sn-head');
    head.append(tick, name,
        el('button', stars()[it.key] ? '★' : '☆', 'sn-icon', e => {
            setStar(it, !stars()[it.key]);
            if (onlyStar.checked) render(); else e.target.textContent = stars()[it.key] ? '★' : '☆';
        }),
        el('button', trash()[it.key] ? '✗废' : '废稿', 'sn-icon', e => {
            if (trash()[it.key]) delete trash()[it.key]; else trash()[it.key] = true;
            save();
            if (onlyTrash.checked) return render();
            e.target.textContent = trash()[it.key] ? '✗废' : '废稿';
            item.classList.toggle('trash', Boolean(trash()[it.key]));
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
    if (trash()[it.key]) item.classList.add('trash');
    item.append(head);
    if (note) item.append(el('div', note, 'sn-note'));
    item.append(body);
    return item;
}

function render() {
    syncGlobal();
    if (onlyGlobal.checked) return renderGlobal();
    const top = list.scrollTop;
    const keep = loaded;
    const tags = [...new Set(Object.values(notes()).flatMap(tagsOf))];
    if (!tags.includes(activeTag)) activeTag = '';
    const all = activeTag ? entries(true) : entries();
    const q = query.value.trim().toLowerCase();
    renderSets(tags);
    const shown = all.filter(it =>
        (!activeTag || tagsOf(notes()[it.key]).includes(activeTag))
        && matches(it, q)
        && (!onlyStar.checked || stars()[it.key])
        && (!onlyTrash.checked || trash()[it.key])
        && (!onlyNew.checked || (!read()[it.key] && it.i !== it.m.swipe_id)));
    if (sortMode) shown.sort((a, b) => sortMode * (a.text.length - b.text.length)); // 按字数
    queue = shown;
    loaded = 0;
    lastQuery = numberOf(q) ? '' : q;
    list.replaceChildren();
    loadMore(Math.max(20, keep));
    if (!shown.length) list.append(el('p', '没有符合条件的分支。'));
    updateActions();
    list.scrollTop = top;
}

let pos;
function place(x, y) {
    const maxX = document.documentElement.clientWidth - dlg.offsetWidth;
    const maxY = window.innerHeight - dlg.offsetHeight;
    pos = { x: Math.max(0, Math.min(x, maxX)), y: Math.max(0, Math.min(y, maxY)) };
    dlg.style.left = pos.x + 'px';
    dlg.style.top = pos.y + 'px';
}

function draggable(bar) {
    bar.onpointerdown = e => {
        if (e.target.closest('button')) return;
        const r = dlg.getBoundingClientRect();
        const dx = e.clientX - r.left, dy = e.clientY - r.top;
        bar.setPointerCapture(e.pointerId);
        bar.onpointermove = m => place(m.clientX - dx, m.clientY - dy);
        bar.onpointerup = bar.onpointercancel = () => { bar.onpointermove = null; };
    };
    window.addEventListener('resize', () => { if (dlg.open) place(pos.x, pos.y); });
}

function toBottom() {
    loadMore(queue.length - loaded);
    list.scrollTop = list.scrollHeight;
}

const trash = () => store('swipeNavTrash');
// 全局收藏：存一份快照到扩展设置里，换聊天也能看
const globalFavs = () => ((ctx().extensionSettings.swipeNav ??= {}).favs ??= {});
const saveGlobal = () => ctx().saveSettingsDebounced?.();
const favId = key => `${ctx().getCurrentChatId?.()}|${key}`;

function syncGlobal() {
    const c = ctx();
    if (!c.extensionSettings || !c.chat) return;
    const favs = globalFavs();
    let changed = false;
    c.chat.forEach((m, f) => (m.swipes ?? []).forEach((_, i) => {
        const key = keyOf(f, m, i);
        if (!stars()[key]) return;
        const item = { chat: String(c.getCurrentChatId?.() ?? ''), floor: f, num: i + 1, text: textOf(m, i), note: notes()[key] ?? '' };
        if (JSON.stringify(favs[favId(key)]) !== JSON.stringify(item)) { favs[favId(key)] = item; changed = true; }
    }));
    if (changed) saveGlobal();
}

function setStar(it, on) {
    if (on) stars()[it.key] = true;
    else {
        delete stars()[it.key];
        if (ctx().extensionSettings) { delete globalFavs()[favId(it.key)]; saveGlobal(); }
    }
    save();
    syncGlobal();
}

function renderGlobal() {
    const q = query.value.trim().toLowerCase();
    queue = [];
    loaded = 0;
    picked.clear();
    setBar.replaceChildren();
    list.replaceChildren();
    for (const [id, fav] of Object.entries(globalFavs())) {
        if (q && !`${fav.chat}\n${fav.text}\n${fav.note}`.toLowerCase().includes(q)) continue;
        const short = fav.text.length > 200 ? `${fav.text.slice(0, 100)}\n……\n${fav.text.slice(-80)}` : fav.text;
        const body = el('div', short, 'sn-text');
        let open = false;
        body.onclick = () => { open = !open; body.textContent = open ? fav.text : short; };
        const name = el('div', '', 'sn-name');
        name.append(el('b', `${fav.floor} 楼 #${fav.num}`), el('small', fav.chat));
        const head = el('div', '', 'sn-head');
        head.append(name,
            el('button', '复制', '', () => copyText(fav.text).then(() => toastr.success('已复制'), e => toastr.error(e.message))),
            el('button', '取消收藏', '', async () => {
                if (!await confirmBox('确定取消这条收藏吗？')) return;
                // 属于当前聊天的话，同时去掉星标
                if (id.startsWith(favId(''))) { delete stars()[id.slice(favId('').length)]; save(); }
                delete globalFavs()[id];
                saveGlobal();
                render();
            }));
        const item = el('div', '', 'sn-item');
        item.append(head);
        if (fav.note) item.append(el('div', fav.note, 'sn-note'));
        item.append(body);
        list.append(item);
    }
    if (!list.children.length) list.append(el('p', '还没有收藏。点分支上的 ☆ 就会出现在这里。'));
    updateActions();
}

// 左右对比
function compare() {
    const two = chosenItems().slice(0, 2);
    queue = [];
    loaded = 0;
    actions.hidden = true;
    const grid = el('div', '', 'sn-compare');
    // 字号可调，记在扩展设置里
    let size = ctx().extensionSettings?.swipeNav?.cmpSize ?? 12;
    const resize = step => {
        size = Math.max(10, Math.min(20, size + step));
        grid.style.fontSize = size + 'px';
        if (ctx().extensionSettings) { cfg().cmpSize = size; saveGlobal(); }
    };
    resize(0);
    for (const it of two) {
        markRead(it);
        const col = el('section');
        const head = el('div', '', 'sn-head');
        head.append(el('b', title(it)), el('button', isLast(it) ? '跳转' : '定位', '', () => go(it)));
        col.append(head, el('div', it.text.replace(/\n\s*\n+/g, '\n\n'), 'sn-text'));
        grid.append(col);
    }
    const top = el('div', '', 'sn-cmpbar');
    top.append(el('button', '← 返回', '', () => render()), el('span'),
        el('button', 'A−', '', () => resize(-1)), el('button', 'A＋', '', () => resize(1)));
    // 中间分隔线：左右拖动改两栏宽度
    const split = r => { grid.style.gridTemplateColumns = `minmax(0,${r}fr) 18px minmax(0,${1 - r}fr)`; };
    const handle = el('div', '', 'sn-split');
    handle.onpointerdown = e => {
        e.preventDefault();
        handle.setPointerCapture(e.pointerId);
        handle.onpointermove = m => {
            const box = grid.getBoundingClientRect();
            split(Math.max(0.2, Math.min(0.8, (m.clientX - box.left) / box.width)));
        };
        handle.onpointerup = handle.onpointercancel = () => { handle.onpointermove = null; };
    };
    grid.children[0]?.after(handle);
    split(0.5);
    top.querySelector('span').after(el('button', '均分', '', () => split(0.5)));
    list.replaceChildren(top, grid);
    list.scrollTop = 0;
}

// 跳转后滚到搜索的那句话，短暂高亮
function findInChat(f, q) {
    if (!q) return;
    setTimeout(() => {
        const box = document.querySelector(`#chat .mes[mesid="${f}"] .mes_text`);
        if (!box) return;
        const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
        let node;
        while ((node = walker.nextNode())) {
            const at = node.textContent.toLowerCase().indexOf(q);
            if (at < 0 || !node.parentElement.getClientRects().length) continue;
            const hit = node.splitText(at);
            hit.splitText(q.length);
            const mark = el('mark', '', 'sn-hit');
            hit.before(mark);
            mark.append(hit);
            mark.scrollIntoView({ block: 'center' });
            setTimeout(() => { const p = mark.parentNode; mark.replaceWith(...mark.childNodes); p?.normalize(); }, 6000);
            return;
        }
        toastr.info('这句话在卡片里或被格式分开了，没法自动定位');
    }, 600);
}

// 0 本楼　1 全部楼层　2 全局收藏
function markScope(n) {
    allFloors.checked = n === 1;
    onlyGlobal.checked = n === 2;
    dlg.querySelectorAll('.sn-tabs button').forEach((b, k) => b.setAttribute('aria-pressed', k === n));
    // 全局收藏里用不上筛选和全选
    filterRow.querySelectorAll('[data-filter], .sn-all').forEach(b => { b.hidden = n === 2; });
}

function setScope(n) {
    markScope(n);
    activeTag = '';
    picked.clear();
    loaded = 0;
    render();
    list.scrollTop = 0;
}

// ——— 悬浮按钮 ———
let fab;
const cfg = () => (ctx().extensionSettings.swipeNav ??= {});

function placeFab(x, y) {
    const maxX = document.documentElement.clientWidth - fab.offsetWidth;
    const maxY = window.innerHeight - fab.offsetHeight;
    const p = { x: Math.max(0, Math.min(x, maxX)), y: Math.max(0, Math.min(y, maxY)) };
    fab.style.left = p.x + 'px';
    fab.style.top = p.y + 'px';
    return p;
}

function updateFab() {
    if (!ctx().extensionSettings) return;
    const c = cfg();
    fab.hidden = c.fabOff === true;
    const icon = () => fab.replaceChildren(el('i', '', 'fa-solid fa-code-branch'));
    if (c.icon) {
        const img = el('img');
        img.draggable = false;
        img.onerror = () => { icon(); toastr.warning('图标图片打不开，先用默认图标'); };
        img.src = c.icon;
        fab.replaceChildren(img);
    } else icon();
    if (!fab.hidden) placeFab(c.x ?? document.documentElement.clientWidth, c.y ?? window.innerHeight * 0.55);
}

function buildFab() {
    fab = el('div');
    fab.id = 'sn-fab';
    fab.title = '分支速览';
    let moved = false;
    fab.onpointerdown = e => {
        const r = fab.getBoundingClientRect();
        const sx = e.clientX, sy = e.clientY;
        moved = false;
        fab.setPointerCapture(e.pointerId);
        fab.onpointermove = m => {
            if (!moved && Math.hypot(m.clientX - sx, m.clientY - sy) < 8) return; // 手抖不算拖动
            moved = true;
            Object.assign(cfg(), placeFab(r.left + m.clientX - sx, r.top + m.clientY - sy));
        };
        fab.onpointerup = fab.onpointercancel = () => {
            fab.onpointermove = null;
            if (moved) saveGlobal();
        };
    };
    fab.onclick = () => { if (!moved) openPanel(); };
    document.body.append(fab);
    window.addEventListener('resize', updateFab);
    updateFab();
}

function setIcon(src) {
    cfg().icon = src;
    saveGlobal();
    updateFab();
}

// 相册图片缩小后再保存；小动图原样保留
function readIcon(file) {
    const reader = new FileReader();
    reader.onload = () => {
        if (file.type === 'image/gif' && file.size < 300000) return setIcon(reader.result);
        const img = new Image();
        img.onload = () => {
            const side = Math.min(img.width, img.height);
            const canvas = el('canvas');
            canvas.width = canvas.height = 128;
            canvas.getContext('2d').drawImage(img, (img.width - side) / 2, (img.height - side) / 2, side, side, 0, 0, 128, 128);
            setIcon(canvas.toDataURL('image/png'));
        };
        img.onerror = () => toastr.error('这张图读不出来，换一张试试');
        img.src = reader.result;
    };
    reader.readAsDataURL(file);
}

function buildSettings() {
    const file = el('input');
    file.type = 'file';
    file.accept = 'image/*';
    file.hidden = true;
    file.onchange = () => { if (file.files[0]) readIcon(file.files[0]); file.value = ''; };
    const label = () => (cfg().fabOff ? '悬浮按钮：关' : '悬浮按钮：开');
    const toggle = el('button', '悬浮按钮', '', () => {
        cfg().fabOff = !cfg().fabOff;
        saveGlobal();
        updateFab();
        toggle.textContent = label();
    });
    if (ctx().extensionSettings) toggle.textContent = label();
    const box = row('sn-bar sn-settings', toggle,
        el('button', '相册选图', '', () => file.click()),
        el('button', '图片链接', '', async () => {
            const c = ctx();
            const url = await c.callGenericPopup('粘贴图片链接（https://…）', c.POPUP_TYPE.INPUT, '');
            if (typeof url !== 'string' || !url.trim()) return;
            if (!/^https?:\/\//i.test(url.trim())) return toastr.warning('链接要以 http 开头');
            setIcon(url.trim());
        }),
        el('button', '默认图标', '', () => setIcon('')),
        file);
    box.hidden = true;
    return box;
}

let sortMode = 0, sortBtn; // 0 原顺序，1 短到长，-1 长到短
function setSort(mode) {
    sortMode = mode;
    sortBtn.textContent = mode === 1 ? '字数↑' : mode === -1 ? '字数↓' : '排序';
    sortBtn.setAttribute('aria-pressed', mode !== 0);
}

function renderSets(tags) {
    setBar.replaceChildren();
    actions.querySelector('.sn-out').hidden = !activeTag;
    if (!tags.length) return;
    const select = el('select');
    select.append(new Option('合集：不筛选', ''), ...tags.map(t => new Option('合集：' + t.slice(1), t)));
    select.value = activeTag;
    select.onchange = () => { activeTag = select.value; picked.clear(); loaded = 0; render(); list.scrollTop = 0; };
    setBar.append(select);
    if (activeTag) setBar.append(
        el('button', '退出合集', '', () => { activeTag = ''; picked.clear(); loaded = 0; render(); showCurrent(); }),
        el('button', '删除合集', '', deleteSet));
}

const dropTag = (key, tag) => {
    const left = (notes()[key] ?? '').replace(/#[^\s#]+/g, t => t === tag ? '' : t).trim();
    if (left) notes()[key] = left; else delete notes()[key];
};

async function deleteSet() {
    const tag = activeTag;
    if (!await confirmBox(`确定删除合集「${tag.slice(1)}」吗？只解散合集，里面的分支不会删除。`)) return;
    for (const key of Object.keys(notes())) dropTag(key, tag);
    save();
    picked.clear();
    render();
}

function removeFromSet() {
    for (const it of chosenItems()) dropTag(it.key, activeTag);
    save();
    picked.clear();
    render();
}

function loadMore(count = 20) {
    for (const it of queue.slice(loaded, loaded + count)) {
        if (!sortMode && (allFloors.checked || activeTag) && it.f !== queue[loaded - 1]?.f) list.append(el('h4', `第 ${it.f} 楼`));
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
    for (const it of chosenItems()) setStar(it, true);
    render();
}

// 合集就是给勾选的分支统一加一个 #名字
// 列出已有合集让人点选；返回名字，新建返回 ''，取消返回 null
function pickSet(names) {
    return new Promise(done => {
        const box = el('dialog', '', 'sn-pick-set');
        let result = null;
        const choose = value => { result = value; box.close(); };
        box.append(el('b', '加入哪个合集？'),
            ...names.map(n => el('button', n, '', () => choose(n))),
            el('button', '＋ 新建合集', '', () => choose('')),
            el('button', '取消', '', () => choose(null)));
        box.onclose = () => { box.remove(); done(result); };
        document.body.append(box);
        box.showModal();
    });
}

async function addToSet() {
    const c = ctx();
    const names = [...new Set(Object.values(notes()).flatMap(tagsOf))].map(t => t.slice(1));
    let value = names.length ? await pickSet(names) : '';
    if (value === null) return;
    if (value === '') value = await c.callGenericPopup('新合集名字', c.POPUP_TYPE.INPUT, '');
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
    allBtn.textContent = queue.length && queue.every(it => picked.has(posOf(it))) ? '取消全选' : '全选';
    actions.hidden = !picked.size;
    actions.querySelector('.sn-cmp').hidden = picked.size !== 2;
    actions.querySelector('b').textContent = `已选 ${picked.size}`;
}

function chip(text, flag, after) {
    const b = el('button', text, '', () => {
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
    dlg.tabIndex = -1;
    dlg.setAttribute('autofocus', '');
    query = el('input');
    query.type = 'search';
    query.placeholder = '搜内容；#9 按序号找';
    query.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { loaded = 0; render(); list.scrollTop = 0; }, 300); };
    tagBar = row('sn-bar');
    list = row('');
    list.id = 'sn-list';
    actions = row('sn-bar sn-actions',
        el('b'),
        el('button', '取消选择', '', () => { picked.clear(); render(); }),
        el('button', '收藏', '', starPicked),
        el('button', '对比', 'sn-cmp', compare),
        el('button', '标废稿', '', () => { for (const it of chosenItems()) trash()[it.key] = true; save(); render(); }),
        el('button', '加入合集', '', addToSet),
        el('button', '移出合集', 'sn-out', removeFromSet),
        el('button', '导出 TXT', '', () => exportPicked('txt')),
        el('button', '导出 MD', '', () => exportPicked('md')),
        el('button', '删除', 'sn-danger', removePicked));
    searchRow = row('sn-bar', query);
    searchRow.hidden = true;
    setBar = row('sn-bar sn-sets');
    const toggleSearch = () => {
        searchRow.hidden = !searchRow.hidden;
        if (!searchRow.hidden) return query.focus();
        query.value = '';
        render();
    };
    const bar = row('sn-bar sn-title', el('b', '分支速览'), el('button', '搜索', '', toggleSearch), el('button', '设置', '', () => { settings.hidden = !settings.hidden; }), el('button', '✕', '', () => dlg.close()));
    draggable(bar);
    const settings = buildSettings();
    dlg.append(
        bar,
        settings,
        searchRow,
        row('sn-bar sn-tabs', ...['本楼', '全部楼层', '全局收藏'].map((t, n) => el('button', t, '', () => setScope(n)))),
        (filterRow = row('sn-bar sn-tools',
            chip('收藏', onlyStar),
            chip('未看', onlyNew),
            chip('废稿', onlyTrash),
            (sortBtn = el('button', '排序', 'sn-all', () => {
                setSort(sortMode === 0 ? 1 : sortMode === 1 ? -1 : 0);
                loaded = 0;
                render();
                list.scrollTop = 0;
            })),
            (allBtn = el('button', '全选', 'sn-all', () => {
                const all = queue.every(it => picked.has(posOf(it)));
                for (const it of queue) all ? picked.delete(posOf(it)) : picked.add(posOf(it));
                render();
            })))),
        setBar,
        list,
        row('sn-bar sn-foot',
            el('button', '顶部', '', () => { list.scrollTop = 0; }),
            el('button', '当前', '', () => showCurrent()),
            el('button', '底部', '', toBottom)),
        actions);
    list.onscroll = () => { if (list.scrollTop + list.clientHeight > list.scrollHeight - 600) loadMore(); };
    document.body.append(dlg);
}

// 读取聊天正文实际在用的字体，美化怎么设的都能跟上
function followFont() {
    const pick = sel => [...document.querySelectorAll(sel)].pop();
    const sample = pick('#chat .mes_text > p') || pick('#chat .mes_text') || document.body;
    document.documentElement.style.setProperty('--sn-font', getComputedStyle(sample).fontFamily);
}

function openPanel() {
    followFont();
    setSort(0);
    query.value = '';
    picked.clear();
    activeTag = '';
    searchRow.hidden = true;
    onlyStar.checked = onlyNew.checked = onlyTrash.checked = onlyGlobal.checked = allFloors.checked = false;
    dlg.querySelectorAll('[data-filter]').forEach(b => b.setAttribute('aria-pressed', false));
    markScope(0);
    dlg.querySelector('.sn-settings').hidden = true;
    dlg.showModal();
    dlg.focus();
    if (pos) place(pos.x, pos.y);
    else place((document.documentElement.clientWidth - dlg.offsetWidth) / 2, (window.innerHeight - dlg.offsetHeight) / 2);
    loaded = 0;
    render();
    showCurrent();
}

jQuery(() => {
    build();
    buildFab();
    // 打开聊天时就迁移旧记录，免得先改了正文
    const c = ctx();
    const migrate = () => { if (ctx().chat?.length) entries(true); };
    c.eventSource?.on(c.eventTypes?.CHAT_CHANGED, () => setTimeout(migrate, 500));
    setTimeout(() => { if (ctx().chat) migrate(); }, 1500);
    const item = el('div', '', 'list-group-item flex-container flexGap5 interactable', openPanel);
    item.tabIndex = 0;
    item.append(el('i', '', 'fa-solid fa-list'), el('span', '分支速览'));
    document.getElementById('extensionsMenu').append(item);
});

// ——— 只复制屏幕上显示的正文（原来的复制按钮不动） ———
// 只拿正文：跳过状态栏、卡片、代码框、折叠块、前端渲染的界面
const SKIP = 'iframe,pre,style,script,details,table,button,input,select,textarea,svg,canvas';
const CARD_PARTS = 'iframe,style,button,input,select,details';

function visibleText(box) {
    const blocks = [];
    let line = '';
    const flush = () => { if (line.trim()) blocks.push(line.trim()); line = ''; };
    const walk = parent => {
        for (const node of parent.childNodes) {
            if (node.nodeType === 3) { line += node.textContent; continue; }
            if (node.nodeType !== 1 || node.matches(SKIP)) continue;
            const shown = getComputedStyle(node);
            if (shown.display === 'none' || shown.visibility === 'hidden' || shown.opacity === '0') continue;
            if (node.tagName === 'BR') { line += '\n'; continue; }
            if (shown.display.startsWith('inline')) { line += node.innerText; continue; }
            flush();
            if (/^(P|H[1-6]|UL|OL|BLOCKQUOTE|HR)$/.test(node.tagName)) { line = node.innerText; flush(); continue; }
            // 带样式或带控件的方框当作卡片；普通外壳继续往里找
            const card = node.hasAttribute('class') || node.hasAttribute('style') || node.querySelector(CARD_PARTS);
            if (!card) walk(node);
            flush();
        }
    };
    walk(box);
    flush();
    return blocks.join('\n\n').replace(/\n{3,}/g, '\n\n');
}

async function copyText(text) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        // 用 http 访问酒馆时没有剪贴板接口，走旧办法
        const area = el('textarea');
        area.value = text;
        area.readOnly = true;
        area.style.cssText = 'position:fixed;opacity:0';
        document.body.append(area);
        area.select();
        const ok = document.execCommand('copy');
        area.remove();
        if (!ok) throw new Error('浏览器不允许复制');
    }
}

function addCopyButtons() {
    const spots = [
        ...document.querySelectorAll('#chat .mes_copy'),
        // 模板里也放一个，新消息会自带
        ...(document.querySelector('#message_template')?.querySelectorAll('.mes_copy') ?? []),
    ];
    for (const spot of spots) {
        if (spot.parentElement.querySelector('.sn-copy')) continue;
        const b = el('div', '', 'mes_button sn-copy fa-solid fa-scissors interactable');
        b.title = '只复制显示的内容';
        b.tabIndex = 0;
        spot.after(b);
    }
}

jQuery(() => {
    addCopyButtons();
    new MutationObserver(addCopyButtons).observe(document.getElementById('chat'), { childList: true });
    document.addEventListener('click', async e => {
        const box = e.target.closest('.sn-copy')?.closest('.mes')?.querySelector('.mes_text');
        if (!box) return;
        if (box.querySelector('textarea')) return toastr.warning('先退出编辑，再复制');
        const text = visibleText(box);
        if (!text) return toastr.warning('没有读到可复制的文字');
        try {
            await copyText(text);
            toastr.success('已复制显示的内容');
        } catch (err) {
            toastr.error(err.message);
        }
    });
});
