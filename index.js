const ctx = () => SillyTavern.getContext();
let dlg, list, query, onlyStar;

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

// 收藏按内容记录，删掉别的分支后不会错位
function keyOf(m, i) {
    let h = 0;
    for (const c of String(m.swipes[i])) h = (h * 31 + c.charCodeAt(0)) | 0;
    return `${target().id}:${h}`;
}
const stars = () => (ctx().chatMetadata.swipeNavStars ??= {});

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

function render() {
    list.replaceChildren();
    const t = target();
    if (!t) return list.append(el('p', '最后一条消息没有可切换的分支。'));
    const m = t.msg;
    const q = query.value.trim().toLowerCase();
    m.swipes.forEach((_, i) => {
        const text = textOf(m, i);
        const key = keyOf(m, i);
        const hit = q ? text.toLowerCase().indexOf(q) : -1;
        if ((q && hit < 0) || (onlyStar.checked && !stars()[key])) return;

        const short = hit >= 0
            ? '…' + text.slice(Math.max(0, hit - 40), hit + 100) + '…'
            : text.length > 200 ? `${text.slice(0, 100)}\n……\n${text.slice(-80)}` : text;
        const body = el('div', short, 'sn-text');
        let open = false;
        body.onclick = () => { open = !open; body.textContent = open ? text : short; };

        const star = el('button', stars()[key] ? '★' : '☆', '', () => {
            if (stars()[key]) delete stars()[key]; else stars()[key] = true;
            ctx().saveMetadataDebounced();
            render();
        });
        const head = el('div', '', 'sn-head');
        head.append(el('b', `#${i + 1}　${text.length} 字${i === m.swipe_id ? '　当前' : ''}`), star,
            el('button', '跳转', '', () => jump(i)));
        const item = el('div', '', i === m.swipe_id ? 'sn-item cur' : 'sn-item');
        item.append(head, body);
        list.append(item);
    });
    if (!list.children.length) list.append(el('p', '没有匹配的分支，换个关键词试试。'));
}

function build() {
    dlg = el('dialog');
    dlg.id = 'sn-dlg';
    const top = el('div', '', 'sn-bar');
    top.append(
        el('button', '⏮ 第一个', '', () => jump(0)),
        el('button', '最后一个 ⏭', '', () => jump(Infinity)),
        el('button', '定位当前', '', () => list.querySelector('.cur')?.scrollIntoView({ block: 'center' })),
        el('button', '关闭', '', () => dlg.close()),
    );
    const find = el('div', '', 'sn-bar');
    query = el('input');
    query.type = 'search';
    query.placeholder = '搜索分支内容';
    query.oninput = render;
    onlyStar = el('input');
    onlyStar.type = 'checkbox';
    onlyStar.onchange = render;
    const label = el('label', '只看收藏');
    label.prepend(onlyStar);
    find.append(query, label);
    list = el('div');
    list.id = 'sn-list';
    dlg.append(top, find, list);
    document.body.append(dlg);
}

function openPanel() {
    query.value = '';
    onlyStar.checked = false;
    render();
    dlg.showModal();
    list.querySelector('.cur')?.scrollIntoView({ block: 'center' });
}

jQuery(() => {
    build();
    const item = el('div', '', 'list-group-item flex-container flexGap5 interactable', openPanel);
    item.tabIndex = 0;
    item.append(el('i', '', 'fa-solid fa-list'), el('span', '分支速览'));
    document.getElementById('extensionsMenu').append(item);
});
