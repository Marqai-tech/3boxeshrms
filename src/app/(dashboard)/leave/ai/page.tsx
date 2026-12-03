'use client';

import { useState, useRef, useEffect, useCallback } from 'react';
import {
  FiSend, FiMessageSquare, FiUser, FiCpu, FiRefreshCw, FiAlertCircle,
  FiCheckCircle, FiZap, FiInfo, FiTrash2,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  source?: 'llama' | 'deterministic' | 'fallback';
  intent?: string;
  actionTaken?: string;
  context?: {
    employeeName?: string;
    role?: string;
    applicableLeaveTypes?: number;
    hasBalances?: boolean;
    hasTeamData?: boolean;
    teamRecords?: number;
  };
  timestamp: string;
}

const EMPLOYEE_QUICK_QUESTIONS = [
  'What leave types am I eligible for?',
  'How many Casual Leaves do I have?',
  'Show my recent leave requests',
  'Apply for 1 day casual leave tomorrow',
  'Who is on leave today?',
  'What are the carry-forward rules?',
];

const HR_QUICK_QUESTIONS = [
  'Who is on leave today?',
  'Who took leave on 15 Dec?',
  'List all leave types configured',
  'Show team leave summary',
  'How many pending leave requests?',
  'Apply for 2 days sick leave tomorrow',
];

export default function LeaveAIPage() {
  const { user } = useAuthStore();
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const isAdmin = user && ['super_admin', 'tenant_admin', 'admin', 'hr_admin', 'ceo', 'manager'].includes(user.role);
  const quickQuestions = isAdmin ? HR_QUICK_QUESTIONS : EMPLOYEE_QUICK_QUESTIONS;

  // Auto-scroll to bottom on new messages
  useEffect(() => {
    if (scrollRef.current) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, loading]);

  // Focus input on mount
  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Welcome message
  useEffect(() => {
    setMessages([{
      id: 'welcome',
      role: 'assistant',
      content: `Hello! I'm your AI Leave Assistant. I can help you understand your leave policies, check balances, and answer questions about leave configuration.${isAdmin ? ' As an HR/admin, you can also ask about team leave records and employee leave history.' : ''}\n\nAsk me anything about your leave, or try one of the quick questions below.`,
      source: 'llama',
      timestamp: new Date().toISOString(),
    }]);
  }, [isAdmin]);

  const sendMessage = useCallback(async (text?: string) => {
    const message = (text || input).trim();
    if (!message || loading) return;

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: message,
      timestamp: new Date().toISOString(),
    };
    setMessages(prev => [...prev, userMsg]);
    setInput('');
    setLoading(true);

    try {
      const response = await fetch('/api/ai/chat', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({
          message,
          history: messages.filter(m => m.id !== 'welcome').slice(-6).map(m => ({ role: m.role, content: m.content })),
        }),
      });

      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);

      const aiMsg: ChatMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.reply || 'I apologize, I could not generate a response. Please try again.',
        source: data.source,
        intent: data.intent,
        actionTaken: data.actionTaken,
        context: data.context,
        timestamp: new Date().toISOString(),
      };
      setMessages(prev => [...prev, aiMsg]);
    } catch (err: any) {
      const errMsg: ChatMessage = {
        id: `e-${Date.now()}`,
        role: 'assistant',
        content: `Sorry, I encountered an error: ${err.message || 'Failed to connect to the AI service'}. Please try again or contact HR.`,
        source: 'fallback',
        timestamp: new Date().toISOString(),
      };
      setMessages(prev => [...prev, errMsg]);
      toast.error('AI request failed');
    } finally {
      setLoading(false);
      inputRef.current?.focus();
    }
  }, [input, loading, messages]);

  const handleSync = async () => {
    setSyncing(true);
    try {
      const r = await fetch('/api/ai/sync', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({}),
      });
      const d = await r.json();
      if (r.ok) {
        toast.success(d.message || 'Sync complete');
      } else {
        toast.error(d.error || 'Sync failed');
      }
    } catch (e: any) {
      toast.error(e.message || 'Sync failed');
    } finally {
      setSyncing(false);
    }
  };

  const clearChat = () => {
    setMessages([{
      id: 'welcome-' + Date.now(),
      role: 'assistant',
      content: `Chat cleared. How can I help you with your leave?`,
      source: 'llama',
      timestamp: new Date().toISOString(),
    }]);
  };

  const handleKeyPress = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  return (
    <div className="flex flex-col h-[calc(100vh-4rem)] max-w-4xl mx-auto">
      {/* Header */}
      <div className="px-4 sm:px-6 py-4 border-b border-slate-200 bg-white">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-cyan-600 flex items-center justify-center text-white">
              <FiMessageSquare className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-2xl font-semibold text-slate-900">AI Leave Assistant</h1>
              <p className="text-xs text-slate-500">
                {isAdmin ? 'HR mode — you can ask about team leave and policies' : 'Employee mode — ask about your leave policies and balances'}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            {isAdmin && (
              <button
                onClick={handleSync}
                disabled={syncing}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50 disabled:opacity-50"
                title="Sync leave configuration into the AI knowledge base"
              >
                <FiZap className={`w-3.5 h-3.5 ${syncing ? 'animate-pulse' : ''}`} />
                {syncing ? 'Syncing...' : 'Sync Knowledge'}
              </button>
            )}
            <button
              onClick={clearChat}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-600 hover:bg-slate-50"
              title="Clear chat history"
            >
              <FiTrash2 className="w-3.5 h-3.5" />
              Clear
            </button>
          </div>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 space-y-4 bg-slate-50">
        {messages.map((msg) => (
          <div key={msg.id} className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}>
            {msg.role === 'assistant' && (
              <div className="w-8 h-8 rounded-full bg-gradient-to-br from-teal-500 to-cyan-600 flex items-center justify-center text-white flex-shrink-0">
                <FiCpu className="w-4 h-4" />
              </div>
            )}
            <div className={`max-w-[80%] ${msg.role === 'user' ? 'order-1' : ''}`}>
              <div className={`rounded-2xl px-4 py-3 text-sm ${
                msg.role === 'user'
                  ? 'bg-blue-600 text-white rounded-tr-sm'
                  : 'bg-white border border-slate-200 text-slate-800 rounded-tl-sm'
              }`}>
                <p className="whitespace-pre-wrap leading-relaxed">{msg.content}</p>
              </div>
              {msg.role === 'assistant' && msg.source && (
                <div className="flex items-center gap-2 mt-1.5 ml-1 flex-wrap">
                  {msg.source === 'llama' ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600">
                      <FiCheckCircle className="w-3 h-3" /> AI-powered · based on HRMS policy data
                    </span>
                  ) : msg.source === 'deterministic' ? (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-blue-600">
                      <FiZap className="w-3 h-3" /> Direct API response · validated against HRMS policy
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-amber-600">
                      <FiAlertCircle className="w-3 h-3" /> Fallback response
                    </span>
                  )}
                  {msg.actionTaken === 'apply_success' && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-medium text-emerald-600">
                      <FiCheckCircle className="w-3 h-3" /> Leave applied
                    </span>
                  )}
                  {msg.context && msg.context.applicableLeaveTypes !== undefined && (
                    <span className="text-[10px] text-slate-400">
                      · {msg.context.applicableLeaveTypes} leave type(s) found
                    </span>
                  )}
                  {msg.context && msg.context.teamRecords !== undefined && msg.context.teamRecords > 0 && (
                    <span className="text-[10px] text-slate-400">
                      · {msg.context.teamRecords} team record(s)
                    </span>
                  )}
                </div>
              )}
            </div>
            {msg.role === 'user' && (
              <div className="w-8 h-8 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 flex-shrink-0 order-2">
                <FiUser className="w-4 h-4" />
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="flex gap-3 justify-start">
            <div className="w-8 h-8 rounded-full bg-gradient-to-br from-teal-500 to-cyan-600 flex items-center justify-center text-white flex-shrink-0">
              <FiCpu className="w-4 h-4" />
            </div>
            <div className="bg-white border border-slate-200 rounded-2xl rounded-tl-sm px-4 py-3">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '0ms' }} />
                <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '150ms' }} />
                <span className="w-2 h-2 bg-blue-400 rounded-full animate-bounce" style={{ animationDelay: '300ms' }} />
                <span className="text-xs text-slate-400 ml-2">Thinking...</span>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Quick questions */}
      {messages.length <= 1 && !loading && (
        <div className="px-4 sm:px-6 py-3 bg-white border-t border-slate-100">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-2 flex items-center gap-1">
            <FiInfo className="w-3 h-3" /> Quick questions
          </p>
          <div className="flex flex-wrap gap-2">
            {quickQuestions.map((q, i) => (
              <button
                key={i}
                onClick={() => sendMessage(q)}
                className="rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:border-blue-400 hover:bg-blue-50 hover:text-blue-700 transition-colors"
              >
                {q}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Input */}
      <div className="px-4 sm:px-6 py-4 border-t border-slate-200 bg-white">
        <div className="flex items-end gap-2">
          <div className="flex-1 relative">
            <textarea
              ref={inputRef}
              value={input}
              onChange={e => setInput(e.target.value)}
              onKeyDown={handleKeyPress}
              placeholder={isAdmin ? "Ask about leave policies, team leave records..." : "Ask about your leave types, balances, policies..."}
              rows={1}
              maxLength={2000}
              className="w-full resize-none rounded-xl border border-slate-200 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400 max-h-32"
              style={{ minHeight: '48px' }}
            />
          </div>
          <button
            onClick={() => sendMessage()}
            disabled={!input.trim() || loading}
            className="inline-flex items-center justify-center w-12 h-12 rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed flex-shrink-0"
          >
            {loading ? <FiRefreshCw className="w-5 h-5 animate-spin" /> : <FiSend className="w-5 h-5" />}
          </button>
        </div>
        <p className="text-[10px] text-slate-400 mt-2 text-center">
          AI responses are based on your HRMS leave configuration. Always verify critical decisions with HR.
        </p>
      </div>
    </div>
  );
}
