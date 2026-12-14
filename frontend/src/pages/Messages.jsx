import { useState, useEffect, useRef, useCallback } from 'react';
import {
  Send, Paperclip, Search, Users, Plus, X,
  Check, CheckCheck, ArrowLeft, MessageCircle, Mail, MessageSquare, AlertTriangle,
} from 'lucide-react';
import { io } from 'socket.io-client';
import { listMessages, sendMessage, markRead, listGroups, createGroup, getLastActivity } from '../services/messageService';
import { listStaff } from '../services/staffService';
import { listCustomers } from '../services/customersService';
import api from '../services/api';
import useAuthStore from '../store/authStore';
import { useT, getT } from '../i18n';
import PageHeader from '../components/layout/PageHeader';
import Button from '../components/ui/Button';
import Input from '../components/ui/Input';
import Modal from '../components/ui/Modal';
import { IconBtn, EDIT_HOVER, DELETE_HOVER } from '../components/shared/IconBtn';
import LoadingSpinner from '../components/shared/LoadingSpinner';
import EmptyState from '../components/ui/EmptyState';
import { ehDoOperador } from '../utils/mensagens';
import { useLingua, linguaActual, localeDe } from '../utils/formatoLingua';
import { rotuloCargo } from './staff/shared';
import { mensagemErro } from '../utils/mensagemErro';
import { uploadDocument, ALLOWED_DOCUMENT_TYPES, MAX_DOCUMENT_SIZE_BYTES } from '../services/uploadService';

/* Texto da mensagem com as ligacoes (http/https) clicaveis -- o React escapa o resto */
function comLigacoes(texto) {
  return String(texto ?? '').split(/(https?:\/\/[^\s]+)/g).map((parte, i) => (
    /^https?:\/\//.test(parte)
      ? <a key={i} href={parte} target="_blank" rel="noopener noreferrer" className="underline break-all">{parte}</a>
      : parte
  ));
}

function formatTime(d, lang) {
  if (!d) return '';
  return new Date(d).toLocaleTimeString(localeDe(lang), { hour: '2-digit', minute: '2-digit' });
}

/* Toque curto de notificacao -- gerado via Web Audio, sem precisar de
   nenhum ficheiro de audio para hospedar.

   Um AudioContext criado de raiz FORA de um gesto directo do utilizador
   arranca suspenso na maioria dos browsers -- como a mensagem chega de
   forma assincrona via socket, nunca havia nenhum clique a acontecer
   nesse preciso instante, por isso o som nunca soava (silencioso, sem
   erro nenhum). A correcao: um UNICO AudioContext partilhado, destravado
   (resume()) no primeiro clique/tecla do operador na pagina -- suficiente
   para os toques seguintes, accionados por eventos assincronos, tocarem
   normalmente. */
let sharedAudioCtx = null;

function unlockAudioContext() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
    if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
  } catch { /* API indisponivel -- silencioso */ }
}

function playNotificationSound() {
  try {
    if (!sharedAudioCtx) return; // ainda sem nenhuma interaccao do utilizador nesta pagina
    if (sharedAudioCtx.state === 'suspended') sharedAudioCtx.resume().catch(() => {});
    const osc  = sharedAudioCtx.createOscillator();
    const gain = sharedAudioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, sharedAudioCtx.currentTime);
    gain.gain.setValueAtTime(0.16, sharedAudioCtx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, sharedAudioCtx.currentTime + 0.35);
    osc.connect(gain);
    gain.connect(sharedAudioCtx.destination);
    osc.start();
    osc.stop(sharedAudioCtx.currentTime + 0.35);
  } catch { /* autoplay bloqueado ou API indisponivel -- silencioso */ }
}

/* Notificacao desktop real (fora da aba/minimizado) -- so quando a
   permissao ja foi concedida (pedida por registerPushNotifications no
   arranque da pagina) e a aba nao esta em foco, para nao duplicar o aviso
   com o que ja se ve directamente no ecra. */
function showDesktopNotification(title, body) {
  try {
    if (!('Notification' in window)) return;
    if (Notification.permission !== 'granted') return;
    if (!document.hidden) return;
    new Notification(title, { body, icon: '/android-chrome-192x192.png', tag: 'saldesk-message' });
  } catch { /* silencioso */ }
}

function ContactAvatar({ contact, online = false, size = 36 }) {
  const isGroup = contact.type === 'group';
  return (
    <div className="relative shrink-0">
      {contact.photo_url && !isGroup ? (
        <img
          src={contact.photo_url}
          alt={contact.label}
          className="rounded-full object-cover"
          style={{ width: size, height: size }}
        />
      ) : (
        <div
          className={`rounded-full flex items-center justify-center text-white font-display font-bold ${isGroup ? 'bg-sand-500' : 'bg-ocean-700'}`}
          style={{ width: size, height: size, fontSize: size * 0.38 }}
        >
          {isGroup ? <Users size={size * 0.44} strokeWidth={1.75} /> : contact.label?.[0]}
        </div>
      )}
      {contact.type === 'staff' && (
        <span className={`absolute -bottom-0.5 -right-0.5 w-2.5 h-2.5 rounded-full border-2 border-white ${online ? 'bg-[var(--success)]' : 'bg-n-300'}`} />
      )}
    </div>
  );
}

function ContactRow({ contact, isOnline, unread, isActive, onClick }) {
  const t = useT();
  const hasUnread = unread > 0;
  return (
    <button
      onClick={onClick}
      aria-current={isActive ? 'true' : undefined}
      className={`w-full flex items-center gap-3 px-3 py-3 min-h-11 text-left hover:bg-n-50 transition-colors border-b border-mare-card focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-sand-500 ${isActive ? 'bg-ocean-50' : ''}`}
    >
      <ContactAvatar contact={contact} online={isOnline} />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-1">
          <p className={`text-sm font-body truncate ${hasUnread || isActive ? 'font-bold text-n-900' : 'font-semibold text-n-900'}`}>{contact.label}</p>
          {hasUnread && (
            <span className="shrink-0 w-5 h-5 rounded-full bg-ocean-700 text-white text-xs font-mono tabular-nums font-bold flex items-center justify-center">
              {unread > 9 ? '9+' : unread}
            </span>
          )}
        </div>
        <p className={`text-xs font-body truncate mt-0.5 ${hasUnread ? 'font-bold text-n-700' : 'text-n-600'}`}>
          {contact.type === 'staff' && isOnline ? (
            <span className="text-[var(--success)]">{t('messagesPage.online')}</span>
          ) : contact.sublabel}
        </p>
      </div>
    </button>
  );
}

async function registerPushNotifications() {
  if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
  if (Notification.permission === 'denied') return;
  try {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') return;
    const registration = await navigator.serviceWorker.ready;
    const vapidKey = import.meta.env.VITE_VAPID_PUBLIC_KEY;
    if (!vapidKey) return;
    const subscription = await registration.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: vapidKey,
    });
    await api.post('/notifications/subscribe', { subscription });
  } catch {}
}

export default function Messages() {
  const t = useT();
  const lang = useLingua();
  const { token, operator } = useAuthStore();

  const [staff,           setStaff]           = useState([]);
  const [groups,          setGroups]           = useState([]);
  const [customers,       setCustomers]        = useState([]);
  const [search,          setSearch]           = useState('');
  const [selectedContact, setSelectedContact]  = useState(null);
  const [guestChannel,    setGuestChannel]     = useState('internal');
  const [lastActivity,    setLastActivity]     = useState({});
  const [messages,        setMessages]         = useState([]);
  const [loadingMsgs,     setLoadingMsgs]      = useState(false);
  const [text,            setText]             = useState('');
  const [attachment,      setAttachment]       = useState(null);
  const [sending,         setSending]          = useState(false);
  const [erroConversa,    setErroConversa]     = useState('');
  const [erroGrupo,       setErroGrupo]        = useState('');
  const [showChat,        setShowChat]         = useState(false);
  const [onlineUsers,     setOnlineUsers]      = useState(new Set());
  const [typingContacts,  setTypingContacts]   = useState(new Set());
  const [unreadCounts,    setUnreadCounts]     = useState({});
  const [groupModal,      setGroupModal]       = useState(false);
  const [groupForm,       setGroupForm]        = useState({ name: '', members: [] });

  const bottomRef          = useRef(null);
  const fileRef            = useRef(null);
  const socketRef          = useRef(null);
  const typingTimerRef     = useRef(null);
  const isTypingRef        = useRef(false);
  const selectedContactRef = useRef(null);
  const customersRef       = useRef([]);

  useEffect(() => { selectedContactRef.current = selectedContact; }, [selectedContact]);
  useEffect(() => { customersRef.current = customers; }, [customers]);

  useEffect(() => {
    Promise.all([listStaff({ status: 'active' }), listGroups()])
      .then(([s, g]) => { setStaff(s || []); setGroups(g || []); })
      .catch(() => {});
    /* So operadores (nao staff) gerem clientes -- falha em silencio para staff */
    listCustomers().then(c => setCustomers(c || [])).catch(() => {});
    getLastActivity().then(a => {
      setLastActivity(a?.actividade || {});
      /* nao lidas do servidor; somam-se as que chegaram pelo socket entretanto */
      const doServidor = a?.naoLidas || {};
      setUnreadCounts(prev => {
        const junto = { ...doServidor };
        for (const [id, n] of Object.entries(prev)) junto[id] = Math.max(junto[id] || 0, n);
        return junto;
      });
    }).catch(() => {});
    registerPushNotifications();

    /* Destrava o toque de notificacao no primeiro clique/tecla do operador
       nesta pagina -- ver comentario junto a unlockAudioContext(). */
    window.addEventListener('pointerdown', unlockAudioContext, { once: true });
    window.addEventListener('keydown', unlockAudioContext, { once: true });
    return () => {
      window.removeEventListener('pointerdown', unlockAudioContext);
      window.removeEventListener('keydown', unlockAudioContext);
    };
  }, []);

  useEffect(() => {
    if (!token || !operator) return;
    const socketUrl = import.meta.env.VITE_API_URL?.replace('/api/v1', '') || 'http://localhost:3001';
    const socket    = io(socketUrl, { auth: { token } });
    socketRef.current = socket;

    socket.on('message:new', (msg) => {
      const cur = selectedContactRef.current;
      const isCurrent = cur && (
        (cur.type === 'staff' && msg.sender_id === cur.id) ||
        (cur.type === 'group' && msg.group_id === cur.id) ||
        (cur.type === 'guest' && msg.recipient_type === 'guest' && msg.recipient_id === cur.id) ||
        (cur.type === 'guest' && msg.sender_type === 'guest' && msg.sender_id === cur.id)
      );

      /* Uma conversa nova do chat publico traz um cliente que ainda nao
         estava na lista carregada no arranque da pagina -- sem isto, a
         mensagem incrementava um contador para um contacto que nunca
         aparecia na barra lateral, ficando invisivel ate a proxima
         actualizacao manual da pagina. */
      if (msg.sender_type === 'guest' && !customersRef.current.some(c => c.id === msg.sender_id)) {
        listCustomers().then(c => setCustomers(c || [])).catch(() => {});
      }

      /* Ordenar a barra lateral por ordem de chegada -- mesmo calculo de
         "quem e o outro lado da conversa" usado no endpoint last-activity. */
      const cid = msg.group_id || (msg.sender_id === operator?.id ? msg.recipient_id : msg.sender_id);
      if (cid) setLastActivity(prev => ({ ...prev, [cid]: msg.created_at }));

      if (!ehDoOperador(msg)) {
        playNotificationSound();
        /* dentro do socket a lingua le-se na hora: o texto do efeito ficaria preso a lingua do arranque */
        const tAgora = getT(linguaActual());
        const origem = msg.group_id ? tAgora('messagesPage.notif.group') : msg.sender_type === 'guest' ? tAgora('messagesPage.notif.guest') : tAgora('messagesPage.notif.staff');
        showDesktopNotification(origem, msg.content?.slice(0, 120) || '');
      }

      if (isCurrent) {
        setMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg]);
        if (!ehDoOperador(msg)) markRead(msg.id).catch(() => {});
      } else if (cid && !ehDoOperador(msg)) {
        setUnreadCounts(prev => ({ ...prev, [cid]: (prev[cid] || 0) + 1 }));
      }
    });

    socket.on('user:online',  ({ userId }) => setOnlineUsers(prev => new Set([...prev, userId])));
    socket.on('user:offline', ({ userId }) => setOnlineUsers(prev => { const s = new Set(prev); s.delete(userId); return s; }));

    socket.on('typing:start', ({ from }) => {
      setTypingContacts(prev => new Set([...prev, from]));
    });
    socket.on('typing:stop', ({ from }) => {
      setTypingContacts(prev => { const s = new Set(prev); s.delete(from); return s; });
    });

    return () => socket.disconnect();
  }, [token, operator]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const emitTypingStop = useCallback(() => {
    const cur = selectedContactRef.current;
    if (!cur || !socketRef.current) return;
    socketRef.current.emit('typing:stop', { to: cur.id });
    isTypingRef.current = false;
  }, []);

  function handleTextChange(e) {
    setText(e.target.value);
    const cur = selectedContactRef.current;
    if (!cur || !socketRef.current) return;

    if (!isTypingRef.current) {
      socketRef.current.emit('typing:start', { to: cur.id });
      isTypingRef.current = true;
    }
    clearTimeout(typingTimerRef.current);
    typingTimerRef.current = setTimeout(emitTypingStop, 2000);
  }

  async function loadMessages(contact) {
    setSelectedContact(contact);
    if (contact.type === 'guest') setGuestChannel('internal');
    setShowChat(true);
    setUnreadCounts(prev => ({ ...prev, [contact.id]: 0 }));
    setLoadingMsgs(true);
    setErroConversa('');
    try {
      const params = contact.type === 'group'
        ? { group_id: contact.id }
        : { recipient_id: contact.id };
      const result = await listMessages(params);
      const msgs   = Array.isArray(result) ? result : (result?.data || []);
      setMessages(msgs);
      const unread = msgs.filter(m => !m.is_read && !ehDoOperador(m));
      unread.forEach(m => markRead(m.id).catch(() => {}));
    } catch (err) {
      setMessages([]);
      setErroConversa(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setLoadingMsgs(false);
    }
  }

  async function handleSend(e) {
    e.preventDefault();
    const content = text.trim();
    if (!content && !attachment) return;

    emitTypingStop();
    clearTimeout(typingTimerRef.current);

    setSending(true);
    setErroConversa('');
    try {
      /* o ficheiro sobe primeiro; a mensagem leva o marcador e a ligacao */
      let ligacao = '';
      if (attachment) {
        ligacao = (await uploadDocument(attachment))?.url || '';
      }
      /* o marcador fica gravado na mensagem para quem a recebe: sempre em portugues */
      const marcador = getT('pt')('messagesPage.attachmentMarker', { name: attachment?.name }) + (ligacao ? ` ${ligacao}` : '');
      const msgContent = attachment
        ? (content ? `${content}\n${marcador}` : marcador)
        : content;

      const payload = {
        content: msgContent,
        ...(selectedContact.type === 'group'
          ? { group_id: selectedContact.id, message_type: 'group', recipient_type: 'group' }
          : selectedContact.type === 'guest'
          ? { recipient_id: selectedContact.id, recipient_type: 'guest', message_type: 'direct', channel: guestChannel }
          : { recipient_id: selectedContact.id, recipient_type: 'staff', message_type: 'direct' }
        ),
      };
      const msg = await sendMessage(payload);
      if (msg) {
        setMessages(prev => prev.find(m => m.id === msg.id) ? prev : [...prev, msg]);
        setLastActivity(prev => ({ ...prev, [selectedContact.id]: msg.created_at }));
      }
      setText('');
      setAttachment(null);
    } catch (err) {
      /* o texto fica na caixa para tentar de novo */
      setErroConversa(mensagemErro(err, t, t('errors.generic')));
    } finally {
      setSending(false);
    }
  }

  /* Nome de quem escreveu (cliente, colaborador ou resposta automatica) */
  function nomeRemetente(msg) {
    if (msg.sender_name) return msg.sender_name;
    if (msg.sender_type === 'guest') {
      return customers.find(c => c.id === msg.sender_id)?.name
        || (selectedContact?.type === 'guest' ? selectedContact.label || selectedContact.name : '')
        || t('messagesPage.customer');
    }
    if (msg.sender_type === 'staff') return staff.find(s => s.id === msg.sender_id)?.name || '';
    if (msg.sender_type === 'manager') return t('messagesPage.manager');
    return '';
  }

  async function handleCreateGroup(e) {
    e.preventDefault();
    setErroGrupo('');
    try {
      const g = await createGroup(groupForm);
      if (g) setGroups(prev => [...prev, g]);
      setGroupModal(false);
      setGroupForm({ name: '', members: [] });
    } catch (err) {
      setErroGrupo(mensagemErro(err, t, t('errors.generic')));
    }
  }

  function handleFileChange(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    /* os mesmos tipos e limite que POST /upload/document aceita */
    if (!ALLOWED_DOCUMENT_TYPES.includes(file.type) || file.size > MAX_DOCUMENT_SIZE_BYTES) {
      setErroConversa(t('messagesPage.attachmentInvalid'));
      return;
    }
    setErroConversa('');
    setAttachment(file);
  }

  const staffContacts = staff.map(s => ({ ...s, type: 'staff', label: s.name, sublabel: rotuloCargo(s.role, t, lang) }));
  const otherContacts = [
    ...groups.map(g    => ({ ...g, type: 'group', label: g.name, sublabel: t('messagesPage.groupSublabel', { n: (g.members || []).length }) })),
    /* so clientes com conversa (ou a aberta); os outros encontram-se pela pesquisa */
    ...customers
      .filter(c => search.trim() || lastActivity[c.id] || unreadCounts[c.id] || selectedContact?.id === c.id)
      .map(c => ({ ...c, type: 'guest', label: c.name, sublabel: c.email || c.phone || t('messagesPage.customer') })),
  ];

  /* Ordem de chegada -- conversa com actividade mais recente primeiro.
     Sort e estavel, por isso quem nao tem nenhuma actividade registada
     (lastActivity[id] undefined) mantem a ordem original, no fim. */
  function byRecency(list) {
    return [...list].sort((a, b) => {
      const ta = lastActivity[a.id] ? new Date(lastActivity[a.id]).getTime() : 0;
      const tb = lastActivity[b.id] ? new Date(lastActivity[b.id]).getTime() : 0;
      return tb - ta;
    });
  }

  function filterBySearch(list) {
    return search.trim() ? list.filter(c => c.label.toLowerCase().includes(search.toLowerCase())) : list;
  }

  const filteredStaff = filterBySearch(byRecency(staffContacts));
  const filteredOther = filterBySearch(byRecency(otherContacts));

  const totalUnread = Object.values(unreadCounts).reduce((a, b) => a + b, 0);

  return (
    <div>
      <PageHeader
        eyebrow={t('nav.sections.clientes')}
        title={`${t('messagesPage.title')}${totalUnread > 0 ? ` (${totalUnread})` : ''}`}
        actions={
          <Button variant="secondary" icon={Plus} onClick={() => setGroupModal(true)}>
            {t('messagesPage.newGroup')}
          </Button>
        }
      />

      <div
        className="flex gap-4"
        style={{ height: 'calc(100vh - 168px)', minHeight: 500 }}
      >
        {/* Contacts sidebar: cartao Mare */}
        <div data-mare-lista className={`flex-col w-full md:w-56 lg:w-72 bg-white border border-mare-card rounded-[18px] overflow-hidden shrink-0 ${showChat ? 'hidden md:flex' : 'flex'}`}>
          <div className="px-3 py-2.5 border-b border-mare-card">
            <div className="relative">
              <Search size={13} strokeWidth={1.75} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-n-500 pointer-events-none" />
              <Input
                type="text"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder={`${t('common.search')}...`}
                className="pl-8"
              />
            </div>
          </div>

          <div className="flex-1 overflow-y-auto">
            {filteredStaff.length === 0 && filteredOther.length === 0 ? (
              <p className="p-4 text-xs font-body text-n-600 text-center">
                {search ? t('common.noResults') : t('messagesPage.emptyList')}
              </p>
            ) : (
              <>
                {filteredStaff.length > 0 && (
                  <>
                    <p className="px-3 pt-2.5 pb-1 text-xs font-body font-bold uppercase tracking-wide text-n-600">{t('messagesPage.staff')}</p>
                    {filteredStaff.map(c => (
                      <ContactRow
                        key={c.id}
                        contact={c}
                        isOnline={onlineUsers.has(c.id)}
                        unread={unreadCounts[c.id] || 0}
                        isActive={selectedContact?.id === c.id}
                        onClick={() => loadMessages(c)}
                      />
                    ))}
                  </>
                )}
                {filteredOther.length > 0 && (
                  <>
                    <p className="px-3 pt-2.5 pb-1 text-xs font-body font-bold uppercase tracking-wide text-n-600">{t('messagesPage.conversations')}</p>
                    {filteredOther.map(c => (
                      <ContactRow
                        key={c.id}
                        contact={c}
                        isOnline={false}
                        unread={unreadCounts[c.id] || 0}
                        isActive={selectedContact?.id === c.id}
                        onClick={() => loadMessages(c)}
                      />
                    ))}
                  </>
                )}
              </>
            )}
          </div>
        </div>

        {/* Chat panel: cartao Mare */}
        <div data-mare-conversa className={`flex-1 min-w-0 flex-col bg-white border border-mare-card rounded-[18px] overflow-hidden ${showChat ? 'flex' : 'hidden md:flex'}`}>
          {!selectedContact ? (
            <div className="flex-1 flex items-center justify-center">
              <EmptyState icon={MessageCircle} title={t('messagesPage.selectConversation')} />
            </div>
          ) : (
            <>
              {/* Chat header */}
              <div className="px-4 py-3 border-b border-mare-card flex flex-wrap items-center gap-3">
                <IconBtn
                  icon={ArrowLeft}
                  label={t('messagesPage.backToList')}
                  onClick={() => setShowChat(false)}
                  hover={EDIT_HOVER}
                  className="md:hidden text-n-600"
                />
                <ContactAvatar
                  contact={selectedContact}
                  online={selectedContact.type === 'staff' && onlineUsers.has(selectedContact.id)}
                  size={32}
                />
                <div className="min-w-0 flex-1 basis-[7rem]">
                  <p className="font-display font-semibold text-sm text-n-900 truncate">{selectedContact.label}</p>
                  {typingContacts.has(selectedContact.id) ? (
                    <p className="text-xs font-body text-ocean-600 italic">{t('messagesPage.typing')}</p>
                  ) : (
                    <p className="text-xs font-body text-n-600 truncate">{selectedContact.sublabel}</p>
                  )}
                </div>
                {selectedContact.type === 'guest' && (
                  <div className="flex flex-wrap max-w-full items-center gap-1 ml-auto bg-mare-head border border-mare-card rounded-sm p-0.5">
                    <button
                      type="button"
                      aria-pressed={guestChannel === 'internal'}
                      onClick={() => setGuestChannel('internal')}
                      title={t('messagesPage.chatTitle')}
                      className={`flex items-center gap-1 px-2 py-1 min-h-11 md:min-h-0 rounded-xs text-xs font-body font-semibold transition-colors ${guestChannel === 'internal' ? 'bg-white text-ocean-700 shadow-sm' : 'text-n-500 hover:text-n-700'}`}
                    >
                      <MessageCircle size={13} strokeWidth={1.75} /> {t('messagesPage.chat')}
                    </button>
                    <button
                      type="button"
                      disabled={!selectedContact.email}
                      aria-pressed={guestChannel === 'email'}
                      onClick={() => setGuestChannel('email')}
                      title={selectedContact.email || t('messagesPage.noEmail')}
                      className={`flex items-center gap-1 px-2 py-1 min-h-11 md:min-h-0 rounded-xs text-xs font-body font-semibold transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${guestChannel === 'email' ? 'bg-white text-ocean-700 shadow-sm' : 'text-n-500 hover:text-n-700'}`}
                    >
                      <Mail size={13} strokeWidth={1.75} /> {t('messagesPage.email')}
                    </button>
                    <button
                      type="button"
                      disabled={!selectedContact.phone}
                      aria-pressed={guestChannel === 'whatsapp'}
                      onClick={() => setGuestChannel('whatsapp')}
                      title={selectedContact.phone || t('messagesPage.noPhone')}
                      className={`flex items-center gap-1 px-2 py-1 min-h-11 md:min-h-0 rounded-xs text-xs font-body font-semibold transition-colors disabled:opacity-30 disabled:cursor-not-allowed ${guestChannel === 'whatsapp' ? 'bg-white text-ocean-700 shadow-sm' : 'text-n-500 hover:text-n-700'}`}
                    >
                      <MessageSquare size={13} strokeWidth={1.75} /> WhatsApp
                    </button>
                  </div>
                )}
              </div>

              {/* Messages area */}
              <div className="flex-1 overflow-y-auto px-[22px] py-4 space-y-3">
                {loadingMsgs ? (
                  <div className="flex justify-center py-8"><LoadingSpinner /></div>
                ) : messages.length === 0 ? (
                  <div className="flex justify-center py-12">
                    <p className="text-xs font-body text-n-600">{t('messagesPage.noMessages')}</p>
                  </div>
                ) : messages.map(msg => {
                  const isMe = ehDoOperador(msg);
                  return (
                    <div key={msg.id} className={`flex min-w-0 ${isMe ? 'justify-end' : 'justify-start'}`}>
                      <div className={`min-w-0 max-w-[72%] break-words px-3 py-2 rounded-md text-sm font-body ${isMe ? 'bg-ocean-700 text-white' : 'bg-mare-head border border-mare-card text-n-800'}`}>
                        {!isMe && (
                          nomeRemetente(msg) ? <p className="text-xs font-semibold mb-1 text-n-600">{nomeRemetente(msg)}</p> : null
                        )}
                        {msg.sender_type === 'system' && (
                          <p className="text-xs font-semibold mb-1 opacity-70">{t('messagesPage.autoReply')}</p>
                        )}
                        <p className="leading-relaxed whitespace-pre-wrap break-words">{comLigacoes(msg.content)}</p>
                        {msg.channel && msg.channel !== 'internal' && (
                          <p className={`flex items-center gap-1 text-xs mt-1 ${msg.delivery_status === 'failed' ? 'text-[var(--error-light)]' : (isMe ? 'text-ocean-100' : 'text-n-600')}`}>
                            {msg.channel === 'email' ? <Mail size={11} strokeWidth={1.75} /> : <MessageSquare size={11} strokeWidth={1.75} />}
                            {msg.delivery_status === 'failed' ? (
                              <span className="flex items-center gap-1"><AlertTriangle size={11} strokeWidth={2} /> {t('messagesPage.deliveryFailed')}</span>
                            ) : msg.channel === 'email' ? t('messagesPage.sentByEmail') : t('messagesPage.sentByWhatsapp')}
                          </p>
                        )}
                        <div className={`flex items-center justify-end gap-1 mt-1 ${isMe ? 'text-ocean-100' : 'text-n-600'}`}>
                          <span className="text-xs font-mono tabular-nums">{formatTime(msg.created_at, lang)}</span>
                          {msg.sender_type === 'manager' && msg.channel === 'internal' && (
                            msg.is_read
                              ? <CheckCheck size={12} strokeWidth={2} className="text-sand-300" />
                              : <Check size={12} strokeWidth={2} />
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div ref={bottomRef} />
              </div>

              {/* Input area */}
              <div className="border-t border-mare-card">
                {attachment && (
                  <div className="px-4 pt-2.5 pb-0 flex items-center gap-2">
                    <div className="flex items-center gap-1.5 bg-ocean-50 border border-ocean-200 rounded-xs px-2 py-1 text-xs font-body text-ocean-700">
                      <Paperclip size={12} strokeWidth={1.75} />
                      <span className="max-w-[180px] truncate">{attachment.name}</span>
                      <IconBtn icon={X} label={t('messagesPage.removeAttachment')} onClick={() => setAttachment(null)} hover={DELETE_HOVER} />
                    </div>
                  </div>
                )}
                {erroConversa && (
                  <p role="alert" className="mx-3 mt-2 rounded-[14px] px-3 py-2 text-sm font-body bg-[var(--error-light)] text-[var(--error)]">{erroConversa}</p>
                )}
                <form onSubmit={handleSend} className="m-3 px-3 py-2 flex items-center gap-2 bg-mare-head border border-mare-card rounded-[14px]">
                  {selectedContact.type !== 'guest' && (
                    <>
                      <input
                        ref={fileRef}
                        type="file"
                        className="hidden"
                        onChange={handleFileChange}
                        accept="application/pdf,image/jpeg,image/png,image/webp"
                      />
                      <IconBtn
                        icon={Paperclip}
                        label={t('messagesPage.attachFile')}
                        title={t('messagesPage.attachFile')}
                        onClick={() => fileRef.current?.click()}
                        hover={EDIT_HOVER}
                        className="text-n-600"
                      />
                    </>
                  )}
                  <div className="flex-1 min-w-0">
                    <Input
                      value={text}
                      onChange={handleTextChange}
                      placeholder={
                        selectedContact.type === 'guest' && guestChannel !== 'internal'
                          ? t(guestChannel === 'email' ? 'messagesPage.writeByEmail' : 'messagesPage.writeByWhatsapp')
                          : t('messagesPage.write')
                      }
                    />
                  </div>
                  <Button
                    type="submit"
                    loading={sending}
                    icon={Send}
                    disabled={
                      (!text.trim() && !attachment) ||
                      (selectedContact.type === 'guest' && guestChannel !== 'internal' && !selectedContact[guestChannel === 'email' ? 'email' : 'phone'])
                    }
                    size="sm"
                    className="min-h-11 md:min-h-0"
                  >
                    {t('messagesPage.send')}
                  </Button>
                </form>
              </div>
            </>
          )}
        </div>
      </div>

      {/* New group modal */}
      <Modal
        open={groupModal}
        onClose={() => setGroupModal(false)}
        title={t('messagesPage.groupModal.title')}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setGroupModal(false)}>{t('common.cancel')}</Button>
            <Button form="group-form" type="submit">{t('messagesPage.groupModal.create')}</Button>
          </>
        }
      >
        <form id="group-form" onSubmit={handleCreateGroup} className="space-y-4">
          {erroGrupo && <p role="alert" className="text-sm font-body text-[var(--error)]">{erroGrupo}</p>}
          <Input
            label={t('messagesPage.groupModal.name')}
            value={groupForm.name}
            onChange={e => setGroupForm({ ...groupForm, name: e.target.value })}
            required
            placeholder={t('messagesPage.groupModal.namePlaceholder')}
          />
          {staff.length > 0 && (
            <div>
              <p className="text-xs font-body font-bold uppercase tracking-wide text-n-600 mb-2">{t('messagesPage.groupModal.members')}</p>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {staff.map(s => (
                  <label key={s.id} className="flex items-center gap-2.5 cursor-pointer py-0.5">
                    <input
                      type="checkbox"
                      className="rounded"
                      checked={groupForm.members.includes(s.id)}
                      onChange={e => {
                        const members = e.target.checked
                          ? [...groupForm.members, s.id]
                          : groupForm.members.filter(id => id !== s.id);
                        setGroupForm({ ...groupForm, members });
                      }}
                    />
                    <span className="text-sm font-body text-n-700">
                      {s.name}
                      <span className="text-n-500"> · {rotuloCargo(s.role, t, lang)}</span>
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
        </form>
      </Modal>
    </div>
  );
}
