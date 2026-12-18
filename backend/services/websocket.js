const WebSocket = require('ws');
const jwt = require('jsonwebtoken');
const config = require('../config/env');
const db = require('../config/database');
const { COOKIE_NAMES } = require('../utils/cookies');
const { isSupabaseAuthEnabled, verifySupabaseAccessToken, syncSupabaseUserToDb } = require('../config/supabase');

function parseCookies(cookieHeader) {
    const cookies = {};
    if (!cookieHeader || typeof cookieHeader !== 'string') return cookies;
    cookieHeader.split(';').forEach((part) => {
        const idx = part.indexOf('=');
        if (idx > 0) {
            const key = part.slice(0, idx).trim();
            const val = decodeURIComponent(part.slice(idx + 1).trim());
            cookies[key] = val;
        }
    });
    return cookies;
}

class WebSocketService {
    constructor() {
        this.wss = null;
        this.userConnections = new Map(); // userId -> Set<WebSocket>
    }

    /**
     * Attach WebSocket server to an existing HTTP server
     * @param {http.Server} server
     */
    attach(server) {
        this.wss = new WebSocket.Server({ server, path: '/ws' });

        this.wss.on('connection', (ws, req) => {
            ws.isAlive = true;
            ws.userId = null;

            ws.on('pong', () => {
                ws.isAlive = true;
            });

            // Auto-authenticate from HttpOnly cookie on upgrade handshake if present
            const cookies = parseCookies(req?.headers?.cookie);
            const cookieToken = cookies[COOKIE_NAMES.user.access];
            if (cookieToken) {
                this._authenticate(ws, cookieToken, { silentOnFail: true });
            }

            ws.on('message', (data) => {
                try {
                    const message = JSON.parse(data.toString());
                    this._handleMessage(ws, message);
                } catch (e) {
                    ws.send(JSON.stringify({ type: 'ERROR', message: 'Invalid JSON message' }));
                }
            });

            ws.on('close', () => {
                this._removeConnection(ws);
            });

            ws.on('error', () => {
                this._removeConnection(ws);
            });

            // Send welcome message
            ws.send(JSON.stringify({
                type: 'CONNECTED',
                message: 'Connected to MargRakshak real-time server. Send AUTH message to authenticate.',
                timestamp: new Date().toISOString(),
            }));
        });

        // Heartbeat ping every 30s to clean up dead connections
        this._heartbeatInterval = setInterval(() => {
            if (!this.wss) return;
            this.wss.clients.forEach((ws) => {
                if (!ws.isAlive) {
                    this._removeConnection(ws);
                    return ws.terminate();
                }
                ws.isAlive = false;
                ws.ping();
            });
        }, 30000);

        console.log('✓ WebSocket server attached at /ws');
    }

    /**
     * Handle incoming WebSocket messages
     */
    _handleMessage(ws, message) {
        switch (message.type) {
            case 'AUTH':
                this._authenticate(ws, message.token);
                break;
            case 'PING':
                ws.send(JSON.stringify({ type: 'PONG', timestamp: new Date().toISOString() }));
                break;
            default:
                ws.send(JSON.stringify({ type: 'ERROR', message: `Unknown message type: ${message.type}` }));
        }
    }

    /**
     * Authenticate WebSocket connection with backend JWT or Supabase Auth token
     */
    async _authenticate(ws, token, { silentOnFail = false } = {}) {
        if (!token) {
            if (!silentOnFail) {
                ws.send(JSON.stringify({ type: 'AUTH_ERROR', message: 'Token required' }));
            }
            return;
        }

        try {
            let userId = null;

            try {
                const decoded = jwt.verify(token, config.jwt.userSecret);
                if (decoded.type !== 'user') throw new Error('Invalid token type');

                const res = await db.query('SELECT id, status FROM users WHERE id = $1', [decoded.userId]);
                if (res.rows.length > 0 && res.rows[0].status === 'active') {
                    userId = res.rows[0].id;
                }
            } catch (_) {
                if (isSupabaseAuthEnabled()) {
                    const sbUser = await verifySupabaseAccessToken(token);
                    if (sbUser) {
                        const synced = await syncSupabaseUserToDb(sbUser);
                        userId = synced.id;
                    }
                }
            }

            if (!userId) {
                if (!silentOnFail) {
                    ws.send(JSON.stringify({ type: 'AUTH_ERROR', message: 'Invalid or expired token' }));
                }
                return;
            }

            ws.userId = String(userId);

            if (!this.userConnections.has(ws.userId)) {
                this.userConnections.set(ws.userId, new Set());
            }
            this.userConnections.get(ws.userId).add(ws);

            if (ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({
                    type: 'AUTH_SUCCESS',
                    userId: ws.userId,
                    message: 'Authenticated. You will receive real-time updates.',
                    timestamp: new Date().toISOString(),
                }));
            }
        } catch (e) {
            if (!silentOnFail && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'AUTH_ERROR', message: 'Invalid or expired token' }));
            }
        }
    }

    /**
     * Remove a WebSocket connection from the user map
     */
    _removeConnection(ws) {
        if (ws.userId && this.userConnections.has(ws.userId)) {
            this.userConnections.get(ws.userId).delete(ws);
            if (this.userConnections.get(ws.userId).size === 0) {
                this.userConnections.delete(ws.userId);
            }
        }
    }

    /**
     * Send a message to a specific user (all their connections)
     */
    sendToUser(userId, event) {
        const connections = this.userConnections.get(String(userId));
        if (!connections) return;

        const payload = JSON.stringify({
            ...event,
            timestamp: new Date().toISOString(),
        });

        connections.forEach((ws) => {
            if (ws.readyState === WebSocket.OPEN) {
                ws.send(payload);
            }
        });
    }

    /**
     * Broadcast to all authenticated users
     */
    broadcast(event) {
        const payload = JSON.stringify({
            ...event,
            timestamp: new Date().toISOString(),
        });

        this.userConnections.forEach((connections) => {
            connections.forEach((ws) => {
                if (ws.readyState === WebSocket.OPEN) {
                    ws.send(payload);
                }
            });
        });
    }

    getStats() {
        return {
            totalConnections: this.wss ? this.wss.clients.size : 0,
            authenticatedUsers: this.userConnections.size,
        };
    }

    shutdown() {
        if (this._heartbeatInterval) {
            clearInterval(this._heartbeatInterval);
        }
        if (this.wss) {
            this.wss.close();
        }
    }
}

const wsService = new WebSocketService();
module.exports = wsService;
