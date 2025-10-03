// frontend/script.js (최종 완성본)
console.log("최종 수정본이 로드되었습니다.");

class MQTTeam {
  constructor() {
    this.nickname = '';
    this.mqttClient = null;
    this.isConnected = false;
    this.messages = [];
    this.activeUsers = new Set();

    // 환경에 맞게 조정
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    this.API_BASE = 'backend:3000/api';
    this.MQTT_BROKER = 'ws://localhost:8083';
    this.MQTT_TOPICS = {
      PUBLIC: 'k8s-chat/public',
      REACTION: 'k8s-chat/reaction'
    };

    this.initEventListeners();
    this.loadInitialData();
  }

  async loadInitialData() {
    await this.loadPreviousMessages();
    await this.loadActiveUsers();
  }

  initEventListeners() {
    const joinBtn = document.getElementById('joinBtn');
    const nicknameInput = document.getElementById('nicknameInput');
    const leaveBtn = document.getElementById('leaveBtn');

    if (joinBtn) joinBtn.addEventListener('click', () => this.handleJoin());
    if (nicknameInput) {
      nicknameInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter') this.handleJoin();
      });
    }
    if (leaveBtn) leaveBtn.addEventListener('click', () => this.handleLeave(false));

    const sendBtn = document.getElementById('sendBtn');
    const messageInput = document.getElementById('messageInput');
    const mentionBtn = document.getElementById('mentionBtn');

    if (sendBtn) sendBtn.addEventListener('click', () => this.sendMessage());
    if (messageInput) {
      messageInput.addEventListener('keypress', (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          this.sendMessage();
        }
      });
      messageInput.addEventListener('input', () => {
        messageInput.style.height = 'auto';
        messageInput.style.height = `${messageInput.scrollHeight}px`;
      });
    }
    if (mentionBtn && messageInput) {
      mentionBtn.addEventListener('click', () => {
        messageInput.focus();
        messageInput.value += '@';
      });
    }

    const sidebar = document.getElementById('sidebar');
    const toggleSidebarBtn = document.getElementById('toggleSidebarBtn');
    if (sidebar && toggleSidebarBtn) {
      toggleSidebarBtn.addEventListener('click', () => {
        const isHidden = sidebar.classList.toggle('hidden');
        const icon = toggleSidebarBtn.querySelector('img');
        if (icon) {
          icon.src = isHidden ? 'Show-user.png' : 'Hide-user.png';
          icon.alt = isHidden ? '펼치기' : '접기';
          toggleSidebarBtn.setAttribute('aria-label', isHidden ? '참여자 패널 펼치기' : '참여자 패널 접기');
        }
      });
    }

    window.addEventListener('beforeunload', () => {
      if (this.nickname) {
        this.handleLeave(true);
      }
    });
  }

  async loadPreviousMessages() {
    try {
      const response = await fetch(`${this.API_BASE}/messages?limit=50`);
      if (!response.ok) {
        console.warn(`메시지 로드 실패: HTTP ${response.status}`);
        this.messages = [];
        return;
      }
      
      const result = await response.json();
      if (result.status === 'success' && Array.isArray(result.data)) {
        this.messages = result.data.map(msg => ({
          id: msg.id,
          nickname: msg.nickname,
          content: msg.content,
          created_at: msg.time || msg.created_at,
          reactions: typeof msg.reactions === 'string' ? JSON.parse(msg.reactions) : (msg.reactions || {}),
          mentions: Array.isArray(msg.mentions) ? msg.mentions : []
        }));
      } else {
        this.messages = [];
      }
    } catch (error) {
      console.error('이전 메시지 로드 실패:', error);
      this.messages = [];
    } finally {
      this.renderMessages();
      this.scrollToBottom();
    }
  }

  async loadActiveUsers() {
    try {
      const response = await fetch(`${this.API_BASE}/active-users`);
      if (response.ok) {
        const result = await response.json();
        if (result.status === 'success' && Array.isArray(result.data)) {
          this.activeUsers = new Set(result.data);
        }
      }
    } catch (error) {
      console.error('활성 사용자 로드 실패:', error);
    } finally {
      this.renderUserList();
      this.updateConnectionStatus();
    }
  }

  async handleJoin() {
    const nicknameInput = document.getElementById('nicknameInput');
    const joinBtn = document.getElementById('joinBtn');
    if (!nicknameInput || !joinBtn) return;

    const nickname = nicknameInput.value.trim();
    if (nickname.length < 2 || nickname.length > 10) return this.showError('닉네임은 2-10자로 입력해주세요');
    if (!/^[a-zA-Z0-9가-힣_-]+$/.test(nickname)) return this.showError('닉네임에는 영문, 한글, 숫자, _, - 만 사용할 수 있습니다');

    joinBtn.disabled = true;
    joinBtn.textContent = 'Connecting...';

    try {
      const response = await fetch(`${this.API_BASE}/join`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nickname })
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || '사용 중인 닉네임입니다');

      this.nickname = nickname;
      await this.connectMQTT();
      await this.loadActiveUsers();
      this.showChatInterface();
      this.clearError();
    } catch (e) {
      console.error('참여 실패:', e);
      this.showError(e.message || '서버 연결에 실패했습니다. 잠시 후 다시 시도해주세요.');
    } finally {
      joinBtn.disabled = false;
      joinBtn.textContent = 'Join Chat';
    }
  }

  showError(msg) {
    const errorElement = document.getElementById('errorMessage');
    if (!errorElement) return;
    errorElement.textContent = msg;
    errorElement.style.display = 'block';
    setTimeout(() => { errorElement.style.display = 'none'; }, 5000);
  }

  clearError() {
    const errorElement = document.getElementById('errorMessage');
    if (errorElement) errorElement.style.display = 'none';
  }

  connectMQTT() {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('MQTT 연결 시간 초과')), 10000);
      
      console.log('MQTT 브로커 연결 시도:', this.MQTT_BROKER);
      
      this.mqttClient = mqtt.connect(this.MQTT_BROKER, {
        clientId: `client_${this.nickname}_${Math.random().toString(16).substr(2, 8)}`,
        clean: true,
        reconnectPeriod: 1000,
        connectTimeout: 30000,
        keepalive: 60,
        path: '/mqtt' // EMQX WebSocket 경로
      });

      this.mqttClient.on('connect', () => {
        clearTimeout(timeout);
        this.isConnected = true;
        this.updateConnectionStatus();
        this.mqttClient.subscribe([this.MQTT_TOPICS.PUBLIC, this.MQTT_TOPICS.REACTION], { qos: 1 }, (err) => {
          if (err) { console.error('토픽 구독 실패:', err); reject(err); }
          else resolve();
        });
      });

      this.mqttClient.on('message', (topic, message) => {
        try {
          const data = JSON.parse(message.toString());
          if (topic === this.MQTT_TOPICS.PUBLIC) this.handleIncomingMessage(data);
          else if (topic === this.MQTT_TOPICS.REACTION) this.handleIncomingReaction(data);
        } catch (error) { console.error('메시지 파싱 오류:', error); }
      });

      this.mqttClient.on('reconnect', () => this.updateConnectionStatus());
      this.mqttClient.on('disconnect', () => { this.isConnected = false; this.updateConnectionStatus(); });
      this.mqttClient.on('error', (err) => { clearTimeout(timeout); console.error('MQTT 연결 오류:', err); reject(err); });
    });
  }

  showChatInterface() {
    document.getElementById('loginContainer').style.display = 'none';
    document.getElementById('chatContainer').style.display = 'flex';
    document.getElementById('messageInput')?.focus();
  }

  sendMessage() {
    const messageInput = document.getElementById('messageInput');
    if (!messageInput) return;
    const content = messageInput.value.trim();
    if (!content || !this.mqttClient?.connected) {
      if (!this.mqttClient?.connected) this.showError('서버에 연결되지 않았습니다.');
      return;
    }
    if (content.length > 1000) return this.showError('메시지는 1000자를 초과할 수 없습니다.');

    const mentions = this.parseMentions(content);
    
    // 백엔드가 DB에 저장하고 ID를 생성하므로, 프론트엔드에서는 임시 메시지를 추가하지 않음
    const message = {
      nickname: this.nickname,
      content,
      mentions
    };

    try {
      this.mqttClient.publish(this.MQTT_TOPICS.PUBLIC, JSON.stringify(message), { qos: 1 });
      messageInput.value = '';
      messageInput.style.height = 'auto';
    } catch (error) {
      console.error('메시지 전송 실패:', error);
      this.showError('메시지 전송에 실패했습니다.');
    }
  }

  parseMentions(content) {
    const mentions = new Set();
    const mentionMatches = content.matchAll(/@(\w+)/g);
    for (const match of mentionMatches) {
      if (this.activeUsers.has(match[1])) {
        mentions.add(match[1]);
      }
    }
    return Array.from(mentions);
  }

  handleIncomingMessage(msg) {
    if (!msg || !msg.nickname) return;
    
    // 이미 존재하는 메시지인지 확인
    const existingIndex = this.messages.findIndex(m => m.id === msg.id);
    
    const processedMessage = { 
      id: msg.id,
      nickname: msg.nickname,
      content: msg.content,
      created_at: msg.created_at || new Date().toISOString(),
      reactions: msg.reactions || {}, 
      mentions: msg.mentions || [] 
    };
    
    if (existingIndex !== -1) {
      // 기존 메시지 업데이트 (리액션 등이 변경될 수 있음)
      this.messages[existingIndex] = processedMessage;
    } else {
      // 새 메시지 추가
      this.messages.push(processedMessage);
    }
    
    this.renderMessages();
    this.scrollToBottom();

    // 자신의 메시지가 아니고 멘션되었을 때만 알림
    if (msg.nickname !== this.nickname && msg.mentions?.includes(this.nickname)) {
      this.showMentionNotification(msg);
    }
  }

  showMentionNotification(msg) {
    if ('Notification' in window && Notification.permission === 'granted') {
      new Notification(`${msg.nickname}님이 멘션했습니다`, {
        body: msg.content.substring(0, 50),
        icon: '/favicon.ico'
      });
    }
  }

  handleIncomingReaction(data) {
    const { messageId, reactionType, nickname } = data;
    
    // messageId가 숫자인지 문자열인지 확인
    const msg = this.messages.find(m => String(m.id) === String(messageId));
    if (!msg) {
      console.warn('리액션 대상 메시지를 찾을 수 없음:', messageId);
      return;
    }

    msg.reactions = msg.reactions || {};
    msg.reactions[reactionType] = msg.reactions[reactionType] || [];
    const userIndex = msg.reactions[reactionType].indexOf(nickname);

    if (userIndex === -1) {
      msg.reactions[reactionType].push(nickname);
    } else {
      msg.reactions[reactionType].splice(userIndex, 1);
    }

    if (msg.reactions[reactionType].length === 0) {
      delete msg.reactions[reactionType];
    }
    
    this.renderMessages();
  }

  renderMessages() {
    const container = document.getElementById('messagesContainer');
    if (!container) return;
    container.innerHTML = this.messages.map(msg => {
      if (!msg || !msg.nickname) return '';
      const isOwn = msg.nickname === this.nickname;
      const messageTime = new Date(msg.created_at || msg.time);
      const messageIdStr = typeof msg.id === 'number' ? msg.id : `'${msg.id}'`;

      return `
        <div class="message ${isOwn ? 'own' : ''}" data-id="${msg.id}">
          <div class="message-content">
            <div class="message-header">
              <span class="message-author">${this.escapeHtml(msg.nickname)}</span>
              <span class="message-time">${messageTime.toLocaleTimeString()}</span>
            </div>
            <div class="message-text-wrapper">
              <div class="message-text">${this.processMessageContent(msg.content)}</div>
              <div class="chat-reaction-row">
                ${!isOwn ? `
                  <div class="chat-reaction-hover-box">
                    <div class="chat-reaction-option like" onclick="mqttTeam.toggleReaction(${messageIdStr}, 'LIKE')"><img src="Like.png" alt="like"></div>
                    <div class="chat-reaction-option dislike" onclick="mqttTeam.toggleReaction(${messageIdStr}, 'DISLIKE')"><img src="Dislike.png" alt="dislike"></div>
                    <div class="chat-reaction-option heart" onclick="mqttTeam.toggleReaction(${messageIdStr}, 'HEART')"><img src="Heart.png" alt="heart"></div>
                  </div>` : ''}
                ${this.renderReactions(msg)}
              </div>
            </div>
          </div>
        </div>`;
    }).join('');
  }

  escapeHtml(text = '') {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
  }

  processMessageContent(content = '') {
    return this.escapeHtml(content)
      .replace(/@(\w+)/g, (match, username) => {
        const isMentionable = this.activeUsers.has(username);
        const isMe = username === this.nickname;
        return isMentionable ? `<span class="mention ${isMe ? 'mention-me' : ''}">${match}</span>` : match;
      });
  }

  renderReactions(msg) {
    if (!msg.reactions || Object.keys(msg.reactions).length === 0) return '';
    const iconMap = { 'LIKE': 'Like.png', 'DISLIKE': 'Dislike.png', 'HEART': 'Heart.png' };
    const messageIdStr = typeof msg.id === 'number' ? msg.id : `'${msg.id}'`;

    return `<div class="chat-reactions">${Object.entries(msg.reactions)
      .filter(([, users]) => users?.length > 0)
      .map(([type, users]) => `
        <div class="chat-reaction-pill ${type.toLowerCase()} ${users.includes(this.nickname) ? 'my-reaction' : ''}" 
             onclick="mqttTeam.toggleReaction(${messageIdStr}, '${type}')" title="${users.join(', ')}">
          <img src="${iconMap[type] || 'Like.png'}" alt="${type.toLowerCase()}">
          <span>${users.length}</span>
        </div>`).join('')}</div>`;
  }

  toggleReaction(messageId, reactionType) {
    if (!this.mqttClient?.connected) {
      return this.showError('서버에 연결되지 않았습니다.');
    }
    
    // messageId를 숫자로 변환 (DB에서는 숫자 ID 사용)
    const numericId = typeof messageId === 'string' ? parseInt(messageId, 10) : messageId;
    
    if (isNaN(numericId)) {
      console.error('유효하지 않은 메시지 ID:', messageId);
      return;
    }
    
    const reactionData = {
      messageId: numericId,
      reactionType,
      nickname: this.nickname
    };
    
    try {
      this.mqttClient.publish(
        this.MQTT_TOPICS.REACTION, 
        JSON.stringify(reactionData), 
        { qos: 1 }
      );
    } catch (error) {
      console.error('리액션 전송 실패:', error);
      this.showError('리액션 전송에 실패했습니다.');
    }
  }

  renderUserList() {
    const userList = document.getElementById('userList');
    const userCount = document.getElementById('userCount');
    if (!userList || !userCount) return;
    const users = Array.from(this.activeUsers).sort();
    userCount.textContent = users.length;
    userList.innerHTML = users.map(user =>
      `<div class="user-item ${user === this.nickname ? 'current' : ''}">
         <div class="user-name">${this.escapeHtml(user)}</div>
       </div>`).join('');
  }

  updateConnectionStatus() {
    const statusText = document.querySelector('#connectionStatus span');
    if (statusText) {
      statusText.textContent = this.isConnected ? `연결됨 • ${this.activeUsers.size}명 온라인` : '연결 끊김';
      statusText.className = this.isConnected ? 'status-connected' : 'status-disconnected';
    }
  }

  scrollToBottom() {
    const container = document.getElementById('messagesContainer');
    if (container) setTimeout(() => { container.scrollTop = container.scrollHeight; }, 50);
  }

  handleLeave(isBeacon = false) {
    if (!this.nickname) return;

    const url = `${this.API_BASE}/leave`;
    const data = JSON.stringify({ nickname: this.nickname });

    // MQTT 연결을 먼저 안전하게 종료
    if (this.mqttClient?.connected) {
      this.mqttClient.end(true); // true: force close
    }

    if (isBeacon && navigator.sendBeacon) {
      const blob = new Blob([data], { type: 'application/json' });
      navigator.sendBeacon(url, blob);
    } else {
      fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: data, keepalive: true })
        .catch(err => console.error("Leave 요청 실패:", err))
        .finally(() => {
          // '나가기' 버튼 클릭 시에만 UI를 초기화
          if (!isBeacon) {
            this.showLoginInterface();
          }
        });
    }
  }

  showLoginInterface() {
    document.getElementById('chatContainer').style.display = 'none';
    document.getElementById('loginContainer').style.display = 'flex';

    this.nickname = '';
    this.isConnected = false;
    this.mqttClient = null;
    this.messages = [];
    this.activeUsers = new Set();

    const nicknameInput = document.getElementById('nicknameInput');
    if (nicknameInput) nicknameInput.value = '';

    this.renderMessages();
    this.renderUserList();
    this.clearError();
  }
}

document.addEventListener('DOMContentLoaded', () => {
  if ('Notification' in window && Notification.permission !== 'granted') {
    Notification.requestPermission();
  }
  window.mqttTeam = new MQTTeam();
});