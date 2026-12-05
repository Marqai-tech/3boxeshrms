'use client';

/**
 * LeaveApprovalWorkflowConfig — the leave module's approval workflow editor.
 *
 * Task 87: extracted verbatim from /leave/leave-policy (where it used to be an
 * inline tab component) so it can render on its own standalone page at
 * /leave/approval-workflows. Same API contract (/api/leave/workflow-config),
 * same unified config payload: approval tiers + workflow options + the
 * policy-rule fields (sandwich, pro-rata, probation, encashment, carry-forward)
 * are saved together as one workflow configuration.
 *
 * UI update: bold green theme + "Understand the Approval Process" banner
 * + "Example Configuration / Key Points" image section. No logic changed.
 */

import { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import {
  FiSettings, FiBookOpen, FiPlus, FiTrash2, FiChevronDown, FiRefreshCw, FiSave,
} from 'react-icons/fi';

interface WorkflowTier {
  tier: number;
  approverType: 'reporting_manager' | 'department_head' | 'hr_admin' | 'tenant_admin' | 'specific_user' | 'specific_employee';
  approverId?: string | null;
  label?: string;
}

interface WorkflowConfig {
  tiers: WorkflowTier[];
  requireAllTiers: boolean;
  autoApproveShortLeave?: boolean;
  shortLeaveMaxDays?: number;
  // Unified policy fields (absorbed from legacy LeavePolicyRule)
  sandwichRuleEnabled?: boolean;
  proRataEnabled?: boolean;
  probationRestriction?: boolean;
  probationMonths?: number;
  encashmentAllowed?: boolean;
  carryForwardGlobal?: boolean;
  maxCarryForwardDays?: number;
}

const APPROVER_TYPE_OPTIONS = [
  { value: 'reporting_manager', label: 'Reporting Manager', description: 'The employee\'s direct reporting manager (Employee.reportingManagerId → User)' },
  { value: 'department_head', label: 'Department Head', description: 'The head of the employee\'s department (Department.headId → User)' },
  { value: 'hr_admin', label: 'HR Admin', description: 'Any user with role "admin" in the tenant' },
  { value: 'tenant_admin', label: 'Tenant Admin', description: 'Any user with role "tenant_admin" in the tenant' },
  { value: 'specific_user', label: 'Specific User', description: 'A specific user by ID (enter below)' },
  { value: 'specific_employee', label: 'Specific Employee', description: 'A specific employee by ID (resolved to their linked userId)' },
];

// Image paths — files are in /public/images/leave/ (Next.js serves /public at root)
const WORKFLOW_FLOW_IMAGE = '/images/leave/approval-workflow-example.png';
const WORKFLOW_EXAMPLE_CONFIG_IMAGE = '/images/leave/approval-example-configuration.png';

// ─── Shared bold-green style tokens ───
const CARD = 'bg-white rounded-2xl border-2 border-green-200 shadow-md p-6';
const CARD_ACCENT = 'bg-white rounded-2xl border-2 border-green-200 border-l-8 border-l-green-600 shadow-md p-6';
const SECTION_TITLE = 'text-base font-extrabold text-green-900';
const LABEL = 'block text-xs font-bold text-green-900 mb-1';
const INPUT = 'w-full px-3 py-2 rounded-lg border-2 border-green-200 text-sm font-medium text-slate-900 focus:outline-none focus:ring-4 focus:ring-green-500/20 focus:border-green-600 bg-white';
const SELECT = `${INPUT} bg-white`;
const CHECK = 'mt-0.5 w-5 h-5 rounded border-2 border-green-400 text-green-600 focus:ring-green-500';
const CHIP = 'px-2.5 py-1 rounded-full bg-green-600 text-white font-bold';
const MINI_CARD = 'p-4 rounded-xl border-2 border-green-200 bg-green-50';
const MINI_TITLE = 'block text-xs font-extrabold text-green-800 uppercase tracking-wide mb-2';

function getAuthHeadersWF() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

export default function LeaveApprovalWorkflowConfig() {
  const [config, setConfig] = useState<WorkflowConfig>({
    tiers: [
      { tier: 1, approverType: 'reporting_manager', label: 'Reporting Manager' },
      { tier: 2, approverType: 'hr_admin', label: 'HR Admin' },
    ],
    requireAllTiers: true,
    autoApproveShortLeave: false,
    shortLeaveMaxDays: 1,
    sandwichRuleEnabled: true,
    proRataEnabled: false,
    probationRestriction: true,
    probationMonths: 6,
    encashmentAllowed: false,
    carryForwardGlobal: true,
    maxCarryForwardDays: 5,
  });
  const [configId, setConfigId] = useState<string | null>(null);
  const [configName, setConfigName] = useState('Default Leave Approval Workflow');
  // BUG_207-210 fix: workflow list + selection + delete + active toggle.
  const [workflowList, setWorkflowList] = useState<Array<{ id: string; name: string; isActive: boolean; description?: string }>>([]);
  const [selectedWorkflowId, setSelectedWorkflowId] = useState<string | null>(null);
  const [configDescription, setConfigDescription] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [configSource, setConfigSource] = useState<'tenant' | 'leave_type' | 'default'>('default');
  // Policy document linkage + employee scope (unification pass)
  const [policyDocumentId, setPolicyDocumentId] = useState<string | null>(null);
  const [employmentType, setEmploymentType] = useState('all');
  const [branchId, setBranchId] = useState<string | null>(null);
  const [departmentId, setDepartmentId] = useState<string | null>(null);
  const [employeeStatus, setEmployeeStatus] = useState('all');
  // Dropdown options
  const [leavePolicies, setLeavePolicies] = useState<Array<{ id: string; title: string; version: string }>>([]);
  const [branches, setBranches] = useState<Array<{ id: string; name: string }>>([]);
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  // Load existing config on mount
  useEffect(() => {
    loadConfig();
    // Fetch policy documents (category=leave) + branches + departments
    const hdrs = getAuthHeadersWF();
    Promise.allSettled([
      fetch('/api/policies?category=leave', { headers: hdrs }),
      fetch('/api/branches', { headers: hdrs }),
      fetch('/api/departments', { headers: hdrs }),
    ]).then(results => {
      if (results[0].status === 'fulfilled' && results[0].value.ok) {
        results[0].value.json().then((d: any) => setLeavePolicies(d.policies || d.data || []));
      }
      if (results[1].status === 'fulfilled' && results[1].value.ok) {
        results[1].value.json().then((d: any) => setBranches(d.branches || d.data || []));
      }
      if (results[2].status === 'fulfilled' && results[2].value.ok) {
        results[2].value.json().then((d: any) => setDepartments(d.departments || d.data || []));
      }
    });
  }, []);

  const loadConfig = async (wfId?: string) => {
    setLoading(true);
    try {
      // BUG_207-210 fix: fetch the workflow list AND the selected config.
      const [cfgRes, listRes] = await Promise.all([
        fetch(wfId ? `/api/leave/workflow-config?id=${wfId}` : '/api/leave/workflow-config', { headers: getAuthHeadersWF() }),
        fetch('/api/leave/workflow-config?list=all', { headers: getAuthHeadersWF() }),
      ]);
      if (listRes.ok) {
        const listData = await listRes.json();
        setWorkflowList(listData.workflows || []);
      }
      if (cfgRes.ok) {
        const data = await cfgRes.json();
        if (data.config) {
          setConfig({
            sandwichRuleEnabled: true,
            proRataEnabled: false,
            probationRestriction: true,
            probationMonths: 6,
            encashmentAllowed: false,
            carryForwardGlobal: true,
            maxCarryForwardDays: 5,
            ...data.config,
          });
          setConfigId(data.configId);
          setSelectedWorkflowId(data.configId);
          setConfigName(data.name || 'Default Leave Approval Workflow');
          setConfigDescription(data.description || '');
          setConfigSource(data.source || 'default');
          setPolicyDocumentId(data.policyDocumentId || null);
          setEmploymentType(data.employmentType || 'all');
          setBranchId(data.branchId || null);
          setDepartmentId(data.departmentId || null);
          setEmployeeStatus(data.employeeStatus || 'all');
        }
      }
    } catch (e) {
      console.error('Failed to load workflow config:', e);
      toast.error('Failed to load workflow configuration');
    } finally {
      setLoading(false);
    }
  };

  // BUG_209 fix: delete a workflow.
  const handleDeleteWorkflow = async (id: string, name: string) => {
    if (!confirm(`Delete "${name}"? This cannot be undone.`)) return;
    try {
      const res = await fetch(`/api/leave/workflow-config?id=${id}`, { method: 'DELETE', headers: getAuthHeadersWF() });
      if (!res.ok) throw new Error('Failed to delete');
      toast.success('Workflow deleted');
      // Reload list + reset to the first available workflow
      loadConfig();
    } catch { toast.error('Failed to delete workflow'); }
  };

  // BUG_210 fix: toggle isActive on a workflow.
  const handleToggleActive = async (id: string, currentActive: boolean) => {
    try {
      const res = await fetch('/api/leave/workflow-config', {
        method: 'PATCH',
        headers: { ...getAuthHeadersWF(), 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, isActive: !currentActive }),
      });
      if (!res.ok) throw new Error('Failed to toggle');
      toast.success(`Workflow ${!currentActive ? 'activated' : 'deactivated'}`);
      // Update the list locally for instant feedback
      setWorkflowList(prev => prev.map(w => w.id === id ? { ...w, isActive: !currentActive } : (currentActive === false ? w : { ...w, isActive: false })));
    } catch { toast.error('Failed to toggle workflow'); }
  };

  // BUG_207 fix: select a specific workflow to edit.
  const handleSelectWorkflow = (id: string) => {
    loadConfig(id);
  };

  // Create a new blank workflow.
  const handleNewWorkflow = () => {
    setConfigId(null);
    setSelectedWorkflowId(null);
    setConfigName('New Leave Approval Workflow');
    setConfigDescription('');
    setConfigSource('default');
    setConfig({
      tiers: [{ tier: 1, approverType: 'reporting_manager', label: 'Reporting Manager' }],
      requireAllTiers: true,
      autoApproveShortLeave: false,
      shortLeaveMaxDays: 1,
      sandwichRuleEnabled: true,
      proRataEnabled: false,
      probationRestriction: true,
      probationMonths: 6,
      encashmentAllowed: false,
      carryForwardGlobal: true,
      maxCarryForwardDays: 5,
    });
    setPolicyDocumentId(null);
    setEmploymentType('all');
    setBranchId(null);
    setDepartmentId(null);
    setEmployeeStatus('all');
  };

  const handleAddTier = () => {
    const nextTier = config.tiers.length + 1;
    setConfig({
      ...config,
      tiers: [...config.tiers, { tier: nextTier, approverType: 'hr_admin', label: `Tier ${nextTier} Approver` }],
    });
  };

  const handleRemoveTier = (tierNum: number) => {
    if (config.tiers.length <= 1) {
      toast.error('At least one tier is required');
      return;
    }
    const newTiers = config.tiers
      .filter(t => t.tier !== tierNum)
      .map((t, i) => ({ ...t, tier: i + 1 })); // Re-number
    setConfig({ ...config, tiers: newTiers });
  };

  const handleTierChange = (tierNum: number, field: 'approverType' | 'approverId' | 'label', value: string) => {
    const newTiers = config.tiers.map(t => {
      if (t.tier === tierNum) {
        return { ...t, [field]: value };
      }
      return t;
    });
    setConfig({ ...config, tiers: newTiers });
  };

  const handleMoveTier = (tierNum: number, direction: 'up' | 'down') => {
    const sortedTiers = [...config.tiers].sort((a, b) => a.tier - b.tier);
    const index = sortedTiers.findIndex(t => t.tier === tierNum);
    if (direction === 'up' && index === 0) return;
    if (direction === 'down' && index === sortedTiers.length - 1) return;
    const swapIndex = direction === 'up' ? index - 1 : index + 1;
    [sortedTiers[index], sortedTiers[swapIndex]] = [sortedTiers[swapIndex], sortedTiers[index]];
    // Re-number
    const renumbered = sortedTiers.map((t, i) => ({ ...t, tier: i + 1 }));
    setConfig({ ...config, tiers: renumbered });
  };

  const handleSave = async () => {
    if (config.tiers.length === 0) {
      toast.error('At least one approval tier is required');
      return;
    }
    for (const tier of config.tiers) {
      if ((tier.approverType === 'specific_user' || tier.approverType === 'specific_employee') && !tier.approverId) {
        toast.error(`Tier ${tier.tier}: Approver ID is required for "${APPROVER_TYPE_OPTIONS.find(o => o.value === tier.approverType)?.label}"`);
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch('/api/leave/workflow-config', {
        method: 'POST',
        headers: getAuthHeadersWF(),
        body: JSON.stringify({
          leaveTypeId: null,
          configId: configId, // BUG_207 fix: pass the selected workflow's ID
          name: configName,
          description: configDescription,
          config,
          policyDocumentId,
          employmentType,
          branchId,
          departmentId,
          employeeStatus,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to save');
      toast.success('Leave approval workflow saved successfully');
      setConfigId(data.configId);
      setSelectedWorkflowId(data.configId);
      setConfigSource('tenant');
      // Reload the workflow list so the sidebar shows the new/updated entry.
      fetch('/api/leave/workflow-config?list=all', { headers: getAuthHeadersWF() })
        .then(r => r.json())
        .then(d => setWorkflowList(d.workflows || []))
        .catch(() => {});
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Failed to save workflow config');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <div className="animate-spin w-10 h-10 border-4 border-green-600 border-t-transparent rounded-full" />
        <span className="ml-3 text-green-800 font-bold">Loading workflow configuration...</span>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* ─── Understand the Approval Process (banner image) ─── */}
      <div className="rounded-3xl border-2 border-green-300 bg-gradient-to-r from-green-100 via-white to-green-100 p-4 sm:p-6 shadow-lg">
        <div className="flex flex-col xl:flex-row xl:items-center gap-5">
          <div className="xl:w-72 flex-shrink-0">
            <span className="inline-block px-4 py-1.5 rounded-full bg-green-600 text-white text-xs font-extrabold shadow">
              Leave Approval Workflows
            </span>
            <h2 className="mt-3 text-3xl font-black text-slate-900 leading-tight">
              Understand the<br />Approval Process
            </h2>
            <p className="mt-2 text-sm font-semibold text-slate-700">
              Each leave type can have a different approval workflow based on your organization policy.
            </p>
          </div>
          <div className="flex-1 min-w-0 overflow-x-auto">
            <img
              src={WORKFLOW_FLOW_IMAGE}
              alt="Approval workflow: Employee applies, Reporting Manager reviews, Department Manager approves, HR Manager approves, HR Admin final approval, Leave approved"
              className="w-full min-w-[640px] h-auto object-contain"
            />
          </div>
        </div>
      </div>

      {/* ─── Workflow list sidebar (BUG_207-210 fix) ─── */}
      {/* Shows all workflows with active/inactive status, select, delete,
          and toggle. Clicking a workflow loads its approval chain. */}
      <div className="bg-white rounded-2xl border-2 border-green-200 shadow-md overflow-hidden">
        <div className="px-4 py-3 bg-green-600 flex items-center justify-between">
          <h3 className="text-sm font-extrabold text-white">Workflows ({workflowList.length})</h3>
          <button onClick={handleNewWorkflow} className="text-xs font-extrabold text-green-700 bg-white hover:bg-green-50 px-3 py-1 rounded-full flex items-center gap-1 shadow-sm">
            <FiPlus className="w-3.5 h-3.5" /> New
          </button>
        </div>
        <div className="divide-y divide-green-100 max-h-40 overflow-y-auto">
          {workflowList.length === 0 ? (
            <p className="px-4 py-3 text-xs font-semibold text-slate-500">No workflows created yet.</p>
          ) : workflowList.map(wf => (
            <div key={wf.id} className={`flex items-center gap-2 px-4 py-2.5 hover:bg-green-50 cursor-pointer ${selectedWorkflowId === wf.id ? 'bg-green-100 border-l-4 border-green-600' : ''}`} onClick={() => handleSelectWorkflow(wf.id)}>
              {/* BUG_210 fix: the active dot reflects the REAL isActive state. */}
              <span className={`w-2.5 h-2.5 rounded-full flex-shrink-0 ${wf.isActive ? 'bg-green-600' : 'bg-slate-300'}`} title={wf.isActive ? 'Active' : 'Inactive'} />
              <div className="flex-1 min-w-0">
                <p className={`text-xs font-bold truncate ${selectedWorkflowId === wf.id ? 'text-green-800' : 'text-slate-800'}`}>{wf.name}</p>
                {wf.description && <p className="text-[10px] font-medium text-slate-500 truncate">{wf.description}</p>}
              </div>
              {/* BUG_210 fix: toggle active/inactive */}
              <button
                onClick={(e) => { e.stopPropagation(); handleToggleActive(wf.id, wf.isActive); }}
                className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors flex-shrink-0 ${wf.isActive ? 'bg-green-600' : 'bg-slate-300'}`}
                title={wf.isActive ? 'Click to deactivate' : 'Click to activate'}
              >
                <span className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${wf.isActive ? 'translate-x-4' : 'translate-x-0.5'}`} />
              </button>
              {/* BUG_209 fix: delete button */}
              <button
                onClick={(e) => { e.stopPropagation(); handleDeleteWorkflow(wf.id, wf.name); }}
                className="p-1.5 rounded text-slate-400 hover:text-red-600 hover:bg-red-50 flex-shrink-0"
                title="Delete workflow"
              >
                <FiTrash2 className="w-4 h-4" />
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* Header */}
      <div className="p-6 rounded-2xl bg-gradient-to-r from-green-600 to-emerald-600 border-2 border-green-700 shadow-lg">
        <div className="flex items-start gap-4">
          <div className="w-14 h-14 rounded-2xl bg-white flex items-center justify-center text-green-600 shadow-md">
            <FiSettings className="w-7 h-7" />
          </div>
          <div className="flex-1">
            <h2 className="text-2xl font-black text-white">Leave Approval Workflow</h2>
            <p className="text-sm font-medium text-green-50 mt-1">
              Configure a dynamic multi-tier approval chain for leave requests. Each tier routes to a specific
              approver (reporting manager, department head, HR admin, or a specific user). Leave requests
              advance through each tier sequentially — if any tier rejects, the request is rejected.
            </p>
            <div className="mt-3 flex items-center gap-2 flex-wrap">
              <span className={`px-3 py-1 rounded-full text-[11px] font-extrabold ${configSource === 'tenant' ? 'bg-white text-green-700' : configSource === 'leave_type' ? 'bg-blue-100 text-blue-800' : 'bg-amber-300 text-amber-900'}`}>
                {configSource === 'tenant' ? '✓ Saved (Tenant-wide)' : configSource === 'leave_type' ? 'Leave-type specific' : 'Default (unsaved)'}
              </span>
              {configId && (
                <span className="text-[10px] text-green-100 font-mono font-semibold">ID: {configId.slice(0, 16)}...</span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Workflow Info */}
      <div className={CARD}>
        <h3 className={`${SECTION_TITLE} mb-4`}>Workflow Information</h3>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label className={LABEL}>Workflow Name</label>
            <input
              type="text"
              value={configName}
              onChange={(e) => setConfigName(e.target.value)}
              className={INPUT}
              placeholder="Default Leave Approval Workflow"
            />
          </div>
          <div>
            <label className={LABEL}>Description (optional)</label>
            <input
              type="text"
              value={configDescription}
              onChange={(e) => setConfigDescription(e.target.value)}
              className={INPUT}
              placeholder="e.g., Standard 2-tier approval for all leave types"
            />
          </div>
        </div>
      </div>

      {/* ═══ POLICY DOCUMENT LINKAGE + EMPLOYEE SCOPE (unification pass) ═══ */}
      <div className={CARD_ACCENT}>
        <h3 className={`${SECTION_TITLE} mb-1 flex items-center gap-2`}>
          <FiBookOpen className="w-5 h-5 text-green-600" /> Policy Document & Employee Scope
        </h3>
        <p className="text-xs font-medium text-slate-600 mb-4">
          Link this workflow to a policy document and restrict which employees it applies to. At leave submission, the most specific matching config wins.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {/* Policy document dropdown */}
          <div className="sm:col-span-2 lg:col-span-1">
            <label className={LABEL}>Policy Document (Leave)</label>
            <select
              value={policyDocumentId || ''}
              onChange={e => setPolicyDocumentId(e.target.value || null)}
              className={SELECT}
            >
              <option value="">— Not Linked —</option>
              {leavePolicies.map(p => (
                <option key={p.id} value={p.id}>{p.title} {p.version ? `(v${p.version})` : ''}</option>
              ))}
            </select>
            <p className="text-[11px] font-medium text-slate-500 mt-1">Pick from the Policy Documents tab (category = leave).</p>
          </div>
          {/* Employment type */}
          <div>
            <label className={LABEL}>Employment Type</label>
            <select
              value={employmentType}
              onChange={e => setEmploymentType(e.target.value)}
              className={SELECT}
            >
              <option value="all">All Types</option>
              <option value="full-time">Full-Time</option>
              <option value="part-time">Part-Time</option>
              <option value="contract">Contract</option>
              <option value="internship">Internship</option>
            </select>
          </div>
          {/* Employee status */}
          <div>
            <label className={LABEL}>Employee Status</label>
            <select
              value={employeeStatus}
              onChange={e => setEmployeeStatus(e.target.value)}
              className={SELECT}
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="on_leave">On Leave</option>
              <option value="inactive">Inactive</option>
            </select>
          </div>
          {/* Branch */}
          <div>
            <label className={LABEL}>Branch</label>
            <select
              value={branchId || ''}
              onChange={e => setBranchId(e.target.value || null)}
              className={SELECT}
            >
              <option value="">All Branches</option>
              {branches.map(b => <option key={b.id} value={b.id}>{b.name}</option>)}
            </select>
          </div>
          {/* Department */}
          <div>
            <label className={LABEL}>Department</label>
            <select
              value={departmentId || ''}
              onChange={e => setDepartmentId(e.target.value || null)}
              className={SELECT}
            >
              <option value="">All Departments</option>
              {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </div>
        </div>
        {/* Scope summary chips */}
        <div className="mt-4 flex flex-wrap items-center gap-2 text-[11px]">
          <span className="text-green-800 font-extrabold uppercase tracking-wide">Applies to:</span>
          <span className={CHIP}>
            {employmentType === 'all' ? 'All employment types' : employmentType}
          </span>
          <span className={CHIP}>
            {employeeStatus === 'all' ? 'All statuses' : employeeStatus}
          </span>
          <span className={CHIP}>
            {branchId ? (branches.find(b => b.id === branchId)?.name || 'Branch') : 'All branches'}
          </span>
          <span className={CHIP}>
            {departmentId ? (departments.find(d => d.id === departmentId)?.name || 'Dept') : 'All departments'}
          </span>
        </div>
      </div>

      {/* Approval Tiers */}
      <div className={CARD}>
        <div className="flex items-center justify-between mb-4">
          <div>
            <h3 className={SECTION_TITLE}>Approval Chain (Tiers)</h3>
            <p className="text-xs font-medium text-slate-600 mt-1">
              Leave requests flow through tiers in order. Tier 1 approves first, then Tier 2, etc.
            </p>
          </div>
          <button
            onClick={handleAddTier}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-extrabold rounded-lg bg-green-600 text-white hover:bg-green-700 shadow-md transition-colors"
          >
            <FiPlus className="w-4 h-4" /> Add Tier
          </button>
        </div>

        <div className="space-y-4">
          {config.tiers.sort((a, b) => a.tier - b.tier).map((tier, idx) => (
            <div key={tier.tier} className="border-2 border-green-200 rounded-xl p-4 bg-green-50/60">
              <div className="flex items-start gap-3">
                {/* Tier number circle */}
                <div className="flex flex-col items-center gap-1">
                  <div className="w-11 h-11 rounded-full bg-gradient-to-br from-green-500 to-emerald-700 flex items-center justify-center text-white font-black text-base shadow-md ring-4 ring-green-100">
                    {tier.tier}
                  </div>
                  {idx < config.tiers.length - 1 && (
                    <div className="w-1 h-6 bg-green-400 rounded" />
                  )}
                </div>

                {/* Tier config */}
                <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div>
                    <label className={LABEL}>Tier Label</label>
                    <input
                      type="text"
                      value={tier.label || ''}
                      onChange={(e) => handleTierChange(tier.tier, 'label', e.target.value)}
                      className={INPUT}
                      placeholder={`Tier ${tier.tier} Approver`}
                    />
                  </div>
                  <div>
                    <label className={LABEL}>Approver Type</label>
                    <select
                      value={tier.approverType}
                      onChange={(e) => handleTierChange(tier.tier, 'approverType', e.target.value)}
                      className={SELECT}
                    >
                      {APPROVER_TYPE_OPTIONS.map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label}</option>
                      ))}
                    </select>
                  </div>
                  {(tier.approverType === 'specific_user' || tier.approverType === 'specific_employee') && (
                    <div>
                      <label className={LABEL}>
                        {tier.approverType === 'specific_user' ? 'User ID' : 'Employee ID'}
                      </label>
                      <input
                        type="text"
                        value={tier.approverId || ''}
                        onChange={(e) => handleTierChange(tier.tier, 'approverId', e.target.value)}
                        className={`${INPUT} font-mono`}
                        placeholder={tier.approverType === 'specific_user' ? 'usr_...' : 'emp_...'}
                      />
                    </div>
                  )}
                </div>

                {/* Move + Remove buttons */}
                <div className="flex flex-col gap-1">
                  <button
                    onClick={() => handleMoveTier(tier.tier, 'up')}
                    disabled={idx === 0}
                    className="p-1 text-green-700 hover:text-white hover:bg-green-600 rounded disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Move up"
                  >
                    <FiChevronDown className="w-4 h-4 rotate-180" />
                  </button>
                  <button
                    onClick={() => handleMoveTier(tier.tier, 'down')}
                    disabled={idx === config.tiers.length - 1}
                    className="p-1 text-green-700 hover:text-white hover:bg-green-600 rounded disabled:opacity-30 disabled:cursor-not-allowed"
                    title="Move down"
                  >
                    <FiChevronDown className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => handleRemoveTier(tier.tier)}
                    className="p-1 text-red-500 hover:text-white hover:bg-red-600 rounded"
                    title="Remove tier"
                  >
                    <FiTrash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Approver type description */}
              <p className="text-[11px] font-semibold text-green-800 mt-2 ml-13">
                {APPROVER_TYPE_OPTIONS.find(o => o.value === tier.approverType)?.description}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Workflow Options */}
      <div className={CARD}>
        <h3 className={`${SECTION_TITLE} mb-4`}>Workflow Options</h3>
        <div className="space-y-4">
          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.requireAllTiers}
              onChange={(e) => setConfig({ ...config, requireAllTiers: e.target.checked })}
              className={CHECK}
            />
            <div>
              <span className="text-sm font-bold text-slate-900">Require all tiers to approve</span>
              <p className="text-xs font-medium text-slate-600 mt-0.5">
                If enabled, the leave request must pass through ALL tiers before being fully approved.
                If disabled, any single approval finalizes the request.
              </p>
            </div>
          </label>

          <label className="flex items-start gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={config.autoApproveShortLeave || false}
              onChange={(e) => setConfig({ ...config, autoApproveShortLeave: e.target.checked })}
              className={CHECK}
            />
            <div>
              <span className="text-sm font-bold text-slate-900">Auto-approve short leaves</span>
              <p className="text-xs font-medium text-slate-600 mt-0.5">
                If enabled, leave requests shorter than the threshold below are auto-approved
                (bypass the workflow entirely).
              </p>
            </div>
          </label>

          {config.autoApproveShortLeave && (
            <div className="ml-8">
              <label className={LABEL}>
                Short Leave Threshold (days)
              </label>
              <input
                type="number"
                min={0.5}
                max={5}
                step={0.5}
                value={config.shortLeaveMaxDays || 1}
                onChange={(e) => setConfig({ ...config, shortLeaveMaxDays: parseFloat(e.target.value) || 1 })}
                className={`${INPUT} w-32`}
              />
              <p className="text-[11px] font-medium text-slate-500 mt-1">
                Leaves of this length or shorter will be auto-approved.
              </p>
            </div>
          )}
        </div>
      </div>

      {/* ═══ UNIFIED POLICY RULES (absorbed from legacy LeavePolicyRule) ═══ */}
      <div className={CARD_ACCENT}>
        <h3 className={`${SECTION_TITLE} mb-1 flex items-center gap-2`}>
          <FiBookOpen className="w-5 h-5 text-green-600" /> Leave Policy Rules
        </h3>
        <p className="text-xs font-medium text-slate-600 mb-4">
          One unified policy — these rule fields and the approval tiers above are saved together as a single workflow configuration.
        </p>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
          {/* Carry-forward */}
          <div className={MINI_CARD}>
            <label className={MINI_TITLE}>Carry-Forward</label>
            <label className="flex items-center gap-2 mb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.carryForwardGlobal ?? true}
                onChange={(e) => setConfig({ ...config, carryForwardGlobal: e.target.checked })}
                className={CHECK}
              />
              <span className="text-sm font-bold text-slate-900">Allow carry-forward of unused leave</span>
            </label>
            {config.carryForwardGlobal && (
              <div>
                <label className="block text-[11px] font-bold text-green-800 mb-1">Max days carryable</label>
                <input
                  type="number" min={0} max={30} step={0.5}
                  value={config.maxCarryForwardDays ?? 5}
                  onChange={(e) => setConfig({ ...config, maxCarryForwardDays: parseFloat(e.target.value) || 0 })}
                  className={`${INPUT} w-32`}
                />
              </div>
            )}
          </div>

          {/* Sandwich rule */}
          <div className={MINI_CARD}>
            <label className={MINI_TITLE}>Sandwich Rule</label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.sandwichRuleEnabled ?? true}
                onChange={(e) => setConfig({ ...config, sandwichRuleEnabled: e.target.checked })}
                className={CHECK}
              />
              <div>
                <span className="text-sm font-bold text-slate-900">Enable sandwich rule</span>
                <p className="text-[11px] font-medium text-slate-600 mt-0.5">Leave between holidays/weekends counts as leave.</p>
              </div>
            </label>
          </div>

          {/* Pro-rata */}
          <div className={MINI_CARD}>
            <label className={MINI_TITLE}>Pro-Rata (Mid-Year Joiners)</label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.proRataEnabled ?? false}
                onChange={(e) => setConfig({ ...config, proRataEnabled: e.target.checked })}
                className={CHECK}
              />
              <div>
                <span className="text-sm font-bold text-slate-900">Enable pro-rata leave allocation</span>
                <p className="text-[11px] font-medium text-slate-600 mt-0.5">New joiners get leave proportional to joining month.</p>
              </div>
            </label>
          </div>

          {/* Encashment */}
          <div className={MINI_CARD}>
            <label className={MINI_TITLE}>Leave Encashment</label>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.encashmentAllowed ?? false}
                onChange={(e) => setConfig({ ...config, encashmentAllowed: e.target.checked })}
                className={CHECK}
              />
              <div>
                <span className="text-sm font-bold text-slate-900">Allow leave encashment</span>
                <p className="text-[11px] font-medium text-slate-600 mt-0.5">Employees can encash unused leave balance.</p>
              </div>
            </label>
          </div>

          {/* Probation */}
          <div className={`${MINI_CARD} md:col-span-2`}>
            <label className={MINI_TITLE}>Probation Restriction</label>
            <label className="flex items-center gap-2 mb-2 cursor-pointer">
              <input
                type="checkbox"
                checked={config.probationRestriction ?? true}
                onChange={(e) => setConfig({ ...config, probationRestriction: e.target.checked })}
                className={CHECK}
              />
              <span className="text-sm font-bold text-slate-900">Restrict leave during probation period</span>
            </label>
            {config.probationRestriction && (
              <div>
                <label className="block text-[11px] font-bold text-green-800 mb-1">Probation period (months)</label>
                <input
                  type="number" min={0} max={24}
                  value={config.probationMonths ?? 6}
                  onChange={(e) => setConfig({ ...config, probationMonths: parseInt(e.target.value, 10) || 0 })}
                  className={`${INPUT} w-32`}
                />
              </div>
            )}
          </div>
        </div>
        <p className="text-[11px] font-semibold text-slate-500 mt-3">
          Note: Leave-type quotas (CL/SL/EL days) are configured per Leave Type in the Leave Types master, not here.
        </p>
      </div>

      {/* Save Button */}
      <div className="flex justify-end gap-3">
        <button
          onClick={() => loadConfig()}
          className="inline-flex items-center gap-2 px-5 py-2.5 bg-white text-green-800 border-2 border-green-600 rounded-xl hover:bg-green-50 font-bold text-sm transition-all"
        >
          <FiRefreshCw className="w-4 h-4" /> Reset
        </button>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-green-600 to-emerald-600 text-white rounded-xl hover:from-green-700 hover:to-emerald-700 font-extrabold text-sm shadow-lg transition-all disabled:opacity-50"
        >
          {saving ? <FiRefreshCw className="w-4 h-4 animate-spin" /> : <FiSave className="w-4 h-4" />}
          {saving ? 'Saving...' : 'Save Workflow Configuration'}
        </button>
      </div>

      {/* Workflow Stages Info */}
      <div className="p-6 rounded-2xl bg-green-50 border-2 border-green-300 shadow-md">
        <h3 className="text-base font-extrabold text-green-900 mb-3 flex items-center gap-2">
          <FiBookOpen className="w-5 h-5" /> How the Workflow Operates
        </h3>
        <div className="space-y-2 text-xs font-medium text-green-900">
          <p><b>1. Submission:</b> When an employee submits a leave request, the system creates an approval step for each tier and notifies the Tier 1 approver.</p>
          <p><b>2. Eligibility & Balance Check:</b> The system verifies the employee has enough accrued leave balance before the workflow begins.</p>
          <p><b>3. Manager Review (Tier 1):</b> The Tier 1 approver receives a notification to approve or reject with comments.</p>
          <p><b>4. Multi-Tier Routing:</b> If Tier 1 approves, the request automatically routes to Tier 2, and so on. If any tier rejects, the workflow stops.</p>
          <p><b>5. Notification & Syncing:</b> On final approval, the system updates the employee, adjusts the leave balance automatically, and notifies all stakeholders.</p>
        </div>
      </div>

      {/* ─── Example Configuration + Key Points (image) ─── */}
      <div className="rounded-3xl border-2 border-green-300 bg-white p-3 sm:p-4 shadow-lg overflow-x-auto">
        <img
          src={WORKFLOW_EXAMPLE_CONFIG_IMAGE}
          alt="Example configuration of approvers per leave type, with key points"
          className="w-full min-w-[720px] h-auto object-contain"
        />
      </div>
    </div>
  );
}