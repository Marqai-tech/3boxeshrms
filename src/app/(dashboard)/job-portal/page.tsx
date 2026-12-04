'use client';

import { useEffect, useState, useCallback, useMemo } from 'react';
import {
  FiSearch, FiMapPin, FiBriefcase, FiStar, FiBookmark,
  FiClock, FiGlobe, FiArrowRight, FiZap, FiUsers, FiCalendar,
  FiDollarSign, FiPlus, FiX, FiEye, FiEdit2, FiTrash2,
} from 'react-icons/fi';
import toast from 'react-hot-toast';
import { useAuthStore } from '@/store/authStore';
import { useCompanyContextStore } from '@/store/companyContextStore';
import ModuleTips from '@/components/ModuleTips';
import ModuleWorkflow from '@/components/ModuleWorkflow';

function getAuthHeaders() {
  const token = typeof window !== 'undefined' ? localStorage.getItem('tb_token') : null;
  return { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) };
}

/* ── Types ── */
interface JobPosting {
  id: string;
  title: string;
  position: string;
  location?: string | null;
  type: string;
  experience?: string | null;
  salary?: string | null;
  description: string;
  requirements?: string | null;
  status: string;
  postedDate: string;
  closingDate?: string | null;
  vacancies: number;
  department?: { id: string; name: string } | null;
  applications?: { id: string; candidateName: string; status: string }[];
  _count?: { applications: number };
}

const jobPortalTips = [
  { title: 'Career Page Branding', description: 'Customize your public career page with company branding, culture highlights, and employee testimonials.' },
  { title: 'SEO Optimization', description: 'Optimize job postings with relevant keywords and structured data to improve visibility on search engines.' },
  { title: 'Application Forms', description: 'Design application forms that balance collecting essential information with a smooth candidate experience.' },
  { title: 'Auto-Screening', description: 'Set up automated screening rules based on qualifications, experience, and skills to shortlist faster.' },
  { title: 'Candidate Experience', description: 'Ensure timely updates and transparent communication throughout the application and interview process.' },
];

const jobPortalWorkflowSteps = [
  { step: 1, title: 'Configure Career Page', description: 'Set up branding and layout' },
  { step: 2, title: 'Publish Job Listings', description: 'Post open positions with details' },
  { step: 3, title: 'Set Application Form', description: 'Customize the application form fields' },
  { step: 4, title: 'Enable Auto-Screening', description: 'Configure screening rules and criteria' },
  { step: 5, title: 'Review Applications', description: 'Evaluate incoming applications' },
  { step: 6, title: 'Shortlist Candidates', description: 'Select candidates for interviews' },
  { step: 7, title: 'Schedule Interviews', description: 'Coordinate interview slots with panel' },
];

function getJobStatusBadge(status: string) {
  const map: Record<string, string> = {
    open: 'thb-badge thb-badge-success',
    closed: 'thb-badge thb-badge-error',
    on_hold: 'thb-badge thb-badge-warning',
    filled: 'thb-badge thb-badge-info',
    draft: 'thb-badge thb-badge-primary',
  };
  return map[status] || 'thb-badge thb-badge-info';
}

function formatDate(d: string | null | undefined) {
  if (!d) return '—';
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
}

export default function JobPortalPage() {
  const { user } = useAuthStore();
  const [searchQuery, setSearchQuery] = useState('');
  const [locationFilter, setLocationFilter] = useState('all');
  const [jobPostings, setJobPostings] = useState<JobPosting[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'browse' | 'featured'>('browse');

  // Apply form state
  const [showApplyForm, setShowApplyForm] = useState(false);
  const [selectedJobId, setSelectedJobId] = useState<string>('');
  const [applyForm, setApplyForm] = useState({
    candidateName: '', candidateEmail: '', candidatePhone: '',
    expectedSalary: '', source: 'portal',
  });
  const [submitting, setSubmitting] = useState(false);

  const fetchJobs = useCallback(async () => {
    try {
      setLoading(true);
      const res = await fetch('/api/recruitment?limit=50', { headers: getAuthHeaders() });
      if (res.ok) {
        const data = await res.json();
        setJobPostings(data.jobPostings || []);
      }
    } catch {
      toast.error('Failed to load jobs');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { queueMicrotask(() => fetchJobs()); }, [fetchJobs]);

  // Extract unique locations
  const uniqueLocations = useMemo(() => {
    const locations = new Set<string>();
    jobPostings.forEach((job) => {
      if (job.location) locations.add(job.location);
    });
    return Array.from(locations).sort();
  }, [jobPostings]);

  // Filter jobs
  const filteredJobs = useMemo(() => {
    return jobPostings.filter((job) => {
      const matchesSearch = job.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (job.department?.name?.toLowerCase() || '').includes(searchQuery.toLowerCase());
      const matchesLocation = locationFilter === 'all' ||
        (job.location?.toLowerCase() || '').includes(locationFilter.toLowerCase());
      return matchesSearch && matchesLocation;
    });
  }, [jobPostings, searchQuery, locationFilter]);

  // Featured jobs: open positions sorted by application count (most popular first), limit to 6
  const featuredJobs = useMemo(() => {
    return jobPostings
      .filter((j) => j.status === 'open')
      .sort((a, b) => {
        const aCount = a._count?.applications || a.applications?.length || 0;
        const bCount = b._count?.applications || b.applications?.length || 0;
        return bCount - aCount;
      })
      .slice(0, 6);
  }, [jobPostings]);

  const handleApply = (jobId: string) => {
    setSelectedJobId(jobId);
    setShowApplyForm(true);
    setApplyForm({ candidateName: '', candidateEmail: '', candidatePhone: '', expectedSalary: '', source: 'portal' });
    setTimeout(() => document.getElementById('apply-form')?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100);
  };

  const handleSubmitApply = async () => {
    if (!applyForm.candidateName || !applyForm.candidateEmail) {
      toast.error('Name and email are required');
      return;
    }
    try {
      setSubmitting(true);
      const res = await fetch('/api/recruitment', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action: 'apply', jobPostingId: selectedJobId, ...applyForm }),
      });
      if (!res.ok) { const d = await res.json(); throw new Error(d.error || 'Failed'); }
      toast.success('Application submitted successfully');
      setShowApplyForm(false);
      fetchJobs();
    } catch (err: unknown) {
      toast.error(err instanceof Error ? err.message : 'Failed to submit application');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-thb-text-primary flex items-center gap-2">
            <FiGlobe className="w-6 h-6 text-sky-500" />
            Job Portal
          </h1>
          <p className="text-thb-text-secondary mt-1">Find your next career opportunity</p>
        </div>
      </div>

      <ModuleTips moduleKey="job_portal" title="Job Portal Tips" tips={jobPortalTips} userRole={user?.role} />
      <ModuleWorkflow moduleKey="job_portal" title="How to Manage the Job Portal" subtitle="Follow this workflow to set up and manage your career portal" steps={jobPortalWorkflowSteps} accentColor="cyan" userRole={user?.role} />

      {/* Task 165: Create Job Posting form (from approved requisition) */}
      {typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('requisitionId') && (
        <CreateJobPostingForm />
      )}

      {/* Search Bar */}
      <div className="thb-card p-6 bg-gradient-to-r from-sky-50 to-green-50 border-sky-200">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <FiSearch className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-thb-text-muted" />
            <input placeholder="Search jobs by title, skill, or keyword..." className="w-full pl-10 pr-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400 h-11" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} />
          </div>
          <select value={locationFilter} onChange={(e) => setLocationFilter(e.target.value)} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400 h-11 w-full sm:w-48">
            <option value="all">All Locations</option>
            {uniqueLocations.filter(loc => loc && loc.trim()).map((loc) => (
              <option key={loc} value={loc.toLowerCase()}>{loc}</option>
            ))}
          </select>
          <button className="h-11 bg-green-500 text-white px-6 rounded-lg hover:bg-blue-600 font-medium text-sm shadow-sm shadow-blue-500/25 transition-colors flex items-center gap-2" onClick={() => fetchJobs()}>
            <FiSearch className="w-4 h-4" /> Search
          </button>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 p-1 bg-slate-100 rounded-lg w-fit">
        <button onClick={() => setActiveTab('browse')} className={`px-4 py-2 rounded-md text-sm font-medium transition-colors ${activeTab === 'browse' ? 'bg-white text-thb-text-primary shadow-sm' : 'text-thb-text-secondary hover:text-thb-text-primary'}`}>
          Browse Jobs
        </button>
        <button onClick={() => setActiveTab('featured')} className={`px-4 py-2 rounded-md text-sm font-medium transition-colors flex items-center gap-1.5 ${activeTab === 'featured' ? 'bg-white text-thb-text-primary shadow-sm' : 'text-thb-text-secondary hover:text-thb-text-primary'}`}>
          <FiStar className="w-4 h-4 text-amber-500" /> Featured
        </button>
      </div>

      {/* Featured Jobs Tab — derived from API data */}
      {activeTab === 'featured' && (
        <div className="space-y-4">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {Array.from({ length: 3 }).map((_, i) => (
                <div key={i} className="thb-card p-5 animate-pulse space-y-3">
                  <div className="h-4 w-24 bg-slate-200 rounded" />
                  <div className="h-5 w-48 bg-slate-200 rounded" />
                  <div className="h-3 w-32 bg-slate-100 rounded" />
                  <div className="h-3 w-40 bg-slate-100 rounded" />
                </div>
              ))}
            </div>
          ) : featuredJobs.length === 0 ? (
            <div className="thb-card p-8 text-center">
              <FiStar className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
              <h3 className="text-thb-text-primary font-semibold mb-1">No Featured Jobs</h3>
              <p className="text-sm text-thb-text-muted">Featured positions will appear here based on popularity and application activity</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {featuredJobs.map(job => {
                const appCount = job._count?.applications || job.applications?.length || 0;
                return (
                  <div key={job.id} className="thb-card thb-card-hover p-5 border-amber-200">
                    <div className="flex items-center justify-between mb-2">
                      <span className="bg-amber-50 text-amber-700 border border-amber-200 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1"><FiZap className="w-3 h-3" /> Featured</span>
                      <span className="bg-sky-50 text-sky-700 border border-sky-200 text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1"><FiUsers className="w-3 h-3" /> {appCount} applicants</span>
                    </div>
                    <h3 className="font-semibold text-sm text-thb-text-primary mb-1">{job.title}</h3>
                    {job.department && (
                      <p className="text-xs text-thb-text-secondary flex items-center gap-1 mb-1">
                        <FiBriefcase className="w-3 h-3" />{job.department.name}
                      </p>
                    )}
                    <div className="flex flex-wrap items-center gap-2 text-xs text-thb-text-muted mb-3">
                      {job.location && <span className="flex items-center gap-1"><FiMapPin className="w-3 h-3" />{job.location}</span>}
                      {job.salary && <span className="flex items-center gap-1"><FiDollarSign className="w-3 h-3" />{job.salary}</span>}
                      <span className="flex items-center gap-1"><FiClock className="w-3 h-3" />{job.type}</span>
                    </div>
                    {job.experience && (
                      <div className="flex flex-wrap gap-1 mb-3">
                        <span className="bg-slate-100 text-slate-700 text-[10px] font-medium px-2 py-0.5 rounded-full">{job.experience}</span>
                      </div>
                    )}
                    <button onClick={() => handleApply(job.id)} className="w-full bg-emerald-600 text-white text-sm font-medium py-2 rounded-lg hover:bg-emerald-700 transition-colors flex items-center justify-center gap-1">
                      Apply Now <FiArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Browse Jobs Tab */}
      {activeTab === 'browse' && (
        <div className="space-y-3">
          <div className="flex items-center gap-2">
            <FiBriefcase className="w-5 h-5 text-green-500" />
            <h2 className="text-lg font-semibold text-thb-text-primary">All Open Positions ({filteredJobs.length})</h2>
          </div>

          {loading ? (
            Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="thb-card p-6 animate-pulse">
                <div className="h-5 w-48 bg-slate-200 rounded mb-3" />
                <div className="h-3 w-32 bg-slate-200 rounded mb-4" />
                <div className="flex gap-4"><div className="h-3 w-20 bg-slate-200 rounded" /><div className="h-3 w-20 bg-slate-200 rounded" /></div>
              </div>
            ))
          ) : filteredJobs.length === 0 ? (
            <div className="text-center py-12 thb-card">
              <FiBriefcase className="w-12 h-12 text-thb-text-muted mx-auto mb-3" />
              <p className="text-thb-text-secondary font-medium">No open positions found</p>
              <p className="text-sm text-thb-text-muted mt-1">
                {searchQuery || locationFilter !== 'all'
                  ? 'Try adjusting your search criteria'
                  : 'Check back later for new opportunities'}
              </p>
              {(searchQuery || locationFilter !== 'all') && (
                <button onClick={() => { setSearchQuery(''); setLocationFilter('all'); }} className="mt-3 px-4 py-2 rounded-lg bg-green-500 text-white text-sm font-medium hover:bg-blue-600 transition-colors">
                  Clear Filters
                </button>
              )}
            </div>
          ) : (
            filteredJobs.map(job => (
              <div key={job.id} className="thb-card thb-card-hover p-5">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap mb-1">
                      <h3 className="font-semibold text-thb-text-primary">{job.title}</h3>
                      <span className={getJobStatusBadge(job.status)}>{job.status.replace('_', ' ')}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-3 text-xs text-thb-text-muted">
                      {job.department && <span className="flex items-center gap-1"><FiBriefcase className="w-3 h-3" />{job.department.name}</span>}
                      {job.location && <span className="flex items-center gap-1"><FiMapPin className="w-3 h-3" />{job.location}</span>}
                      <span className="flex items-center gap-1"><FiClock className="w-3 h-3" />{job.type}</span>
                      <span className="flex items-center gap-1"><FiUsers className="w-3 h-3" />{job._count?.applications || job.applications?.length || 0} applicants</span>
                      <span className="flex items-center gap-1"><FiCalendar className="w-3 h-3" />{formatDate(job.postedDate)}</span>
                      {job.vacancies > 1 && <span className="flex items-center gap-1"><FiUsers className="w-3 h-3" />{job.vacancies} positions</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <button className="p-2 rounded-lg text-thb-text-muted hover:text-amber-500 hover:bg-amber-50 transition-colors"><FiBookmark className="w-4 h-4" /></button>
                    <button onClick={() => handleApply(job.id)} className="px-4 py-2 bg-emerald-600 text-white text-sm font-medium rounded-lg hover:bg-emerald-700 transition-colors flex items-center gap-1.5">
                      Apply <FiArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* Apply Form */}
      {showApplyForm && (
        <div id="apply-form" className="thb-card border-l-4 border-l-emerald-500">
          <div className="p-6">
            <div className="flex items-center justify-between mb-6">
              <h2 className="text-lg font-semibold text-thb-text-primary">Apply for Position</h2>
              <button onClick={() => setShowApplyForm(false)} className="p-2 rounded-lg text-thb-text-muted hover:text-thb-text-primary hover:bg-slate-100 transition-colors"><FiX className="w-5 h-5" /></button>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Full Name <span className="text-red-500 font-bold">*</span></label>
                <input value={applyForm.candidateName} onChange={e => setApplyForm(p => ({ ...p, candidateName: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400" placeholder="John Doe" />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Email <span className="text-red-500 font-bold">*</span></label>
                <input type="email" value={applyForm.candidateEmail} onChange={e => setApplyForm(p => ({ ...p, candidateEmail: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400" placeholder="john@example.com" />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Phone</label>
                <input value={applyForm.candidatePhone} onChange={e => setApplyForm(p => ({ ...p, candidatePhone: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400" placeholder="+91 98765 43210" />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Expected Salary</label>
                <input value={applyForm.expectedSalary} onChange={e => setApplyForm(p => ({ ...p, expectedSalary: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400" placeholder="e.g., ₹15L" />
              </div>
              <div>
                <label className="block text-xs font-medium text-thb-text-secondary mb-1">Source</label>
                <select value={applyForm.source} onChange={e => setApplyForm(p => ({ ...p, source: e.target.value }))} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-green-500/20 focus:border-green-400">
                  <option value="portal">Job Portal</option>
                  <option value="referral">Referral</option>
                  <option value="linkedin">LinkedIn</option>
                  <option value="other">Other</option>
                </select>
              </div>
            </div>
            <div className="flex items-center justify-end gap-3 mt-6 pt-4 border-t border-thb-border">
              <button onClick={() => setShowApplyForm(false)} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</button>
              <button onClick={handleSubmitApply} disabled={submitting} className="px-6 py-2.5 rounded-lg bg-emerald-600 text-white text-sm font-medium hover:bg-emerald-700 disabled:opacity-50 shadow-sm shadow-emerald-500/25 transition-colors">
                {submitting ? 'Submitting...' : 'Submit Application'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// Task 165: Create Job Posting form — appears when navigated from an approved requisition
function CreateJobPostingForm() {
  const [form, setForm] = useState({
    title: '', description: '', requirements: '', departmentId: '', location: '',
    type: 'full-time', experience: '', salary: '', closingDate: '', vacancies: 1,
  });
  const [saving, setSaving] = useState(false);
  const [requisitionId, setRequisitionId] = useState('');
  // Departments come ONLY from company master data (Company → Departments) —
  // and the request must match the Employee module EXACTLY: company scope
  // (scopeQuery → ?companyId=…) + server-side name-dedupe, never ?noDedupe=1
  // (that exposed every company's own copy of "Finance"/"Accounts").
  const { scopeQuery } = useCompanyContextStore();
  const [departments, setDepartments] = useState<Array<{ id: string; name: string }>>([]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    setRequisitionId(params.get('requisitionId') || '');
    setForm({
      title: params.get('title') || '',
      description: '',
      requirements: params.get('skills') ? `Required skills: ${params.get('skills')}${params.get('qualification') ? `\nQualification: ${params.get('qualification')}` : ''}` : '',
      departmentId: params.get('departmentId') || '',
      location: '',
      type: params.get('type') || 'full-time',
      experience: params.get('experience') || '',
      salary: params.get('salary') || '',
      closingDate: params.get('closingDate') || '',
      vacancies: parseInt(params.get('vacancies') || '1'),
    });
  }, []);

  // Load departments from company master data for the dropdown — same
  // request as the Employee and Requisition screens (company scope + dedupe).
  useEffect(() => {
    (async () => {
      try {
        const sq = scopeQuery();
        const res = await fetch(`/api/departments?limit=500${sq ? `&${sq}` : ''}`, { headers: getAuthHeaders() });
        const json = await res.json().catch(() => null);
        const rows: any[] = json?.departments || json?.data || [];
        setDepartments(rows.filter((d: any) => d?.id && d?.name).map((d: any) => ({ id: d.id, name: d.name })));
      } catch { /* non-fatal — dropdown falls back to the "no departments" state */ }
    })();
  }, [scopeQuery]);

  // Prefill from the requisition link: ?departmentId= used to carry a NAME
  // (legacy) and now carries the master-data ID. Normalize either to the ID.
  useEffect(() => {
    if (departments.length === 0 || !form.departmentId) return;
    if (departments.some(d => d.id === form.departmentId)) return; // already a valid ID
    const byName = departments.find(d => d.name.toLowerCase() === form.departmentId.toLowerCase());
    if (byName) setForm(f => ({ ...f, departmentId: byName.id }));
  }, [departments, form.departmentId]);

  const handlePublish = async (status: 'open' | 'draft') => {
    if (!form.title || !form.description || !form.departmentId) {
      toast.error('Title, description, and department are required');
      return;
    }
    // RD-017 fix: Validate closing date is not in the past
    if (form.closingDate) {
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const closingDate = new Date(form.closingDate);
      if (closingDate < today) {
        toast.error('Closing date cannot be earlier than today');
        return;
      }
    }
    setSaving(true);
    try {
      const res = await fetch('/api/jobs', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ ...form, status, requisitionId }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to create job posting');
      toast.success(status === 'open' ? 'Job posting published!' : 'Job posting saved as draft');
      // Clear the query params and reload
      window.location.href = '/job-portal';
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="overflow-hidden rounded-2xl border border-violet-100 bg-white shadow-sm">
      <div className="bg-gradient-to-r from-violet-700 via-indigo-600 to-sky-600 px-5 py-5 text-white sm:px-7">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div className="mb-1 flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-100"><FiBriefcase className="h-4 w-4" /> Approved requisition</div>
            <h2 className="text-xl font-bold">Create Job Posting</h2>
            <p className="mt-1 text-sm text-violet-100">Review the prefilled role details, complete the job description, and publish.</p>
          </div>
          <span className="w-fit rounded-full bg-white/15 px-3 py-1.5 text-xs font-semibold ring-1 ring-white/25">{requisitionId || 'New posting'}</span>
        </div>
      </div>
      <div className="p-6">
        <div className="mb-5 grid grid-cols-1 gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4 sm:grid-cols-3">
          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Role</p><p className="mt-1 text-sm font-semibold text-slate-800">{form.title || 'Position title'}</p></div>
          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Department</p><p className="mt-1 text-sm font-semibold text-slate-800">{departments.find(d => d.id === form.departmentId)?.name || form.departmentId || 'Department'}</p></div>
          <div><p className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Requisition status</p><p className="mt-1 text-sm font-semibold text-emerald-700">Approved · Ready to publish</p></div>
        </div>
        <div className="mb-3 flex items-center gap-2 text-sm font-semibold text-slate-800"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700">1</span> Role details</div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Job Title <span className="text-red-500">*</span></label>
            <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Department <span className="text-red-500">*</span></label>
            {departments.length > 0 ? (
              <select required value={form.departmentId} onChange={(e) => setForm({ ...form, departmentId: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400">
                <option value="">Select department…</option>
                {departments.map(d => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            ) : (
              <div>
                <select required disabled value="" className="w-full px-3 py-2.5 rounded-lg border border-thb-border bg-slate-50 text-sm text-slate-400">
                  <option value="">No departments found</option>
                </select>
                <p className="mt-1 text-[10px] text-amber-600">Departments come from Company → Departments master data. None exist yet — ask HR/Admin to create one, then refresh.</p>
              </div>
            )}
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Location</label>
            <input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. Bangalore, India" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Employment Type</label>
            <select value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400">
              <option value="full-time">Full-time</option>
              <option value="part-time">Part-time</option>
              <option value="contract">Contract</option>
              <option value="internship">Internship</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Experience</label>
            <input value={form.experience} onChange={(e) => setForm({ ...form, experience: e.target.value })} placeholder="e.g. 3-5 years" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Salary Range</label>
            <input value={form.salary} onChange={(e) => setForm({ ...form, salary: e.target.value })} placeholder="e.g. 500000-700000 INR" className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Vacancies</label>
            <input type="number" min={1} value={form.vacancies} onChange={(e) => setForm({ ...form, vacancies: parseInt(e.target.value) || 1 })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div>
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Application Deadline</label>
            <input type="date" value={form.closingDate} onChange={(e) => setForm({ ...form, closingDate: e.target.value })} className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <div className="mb-3 mt-2 flex items-center gap-2 text-sm font-semibold text-slate-800"><span className="flex h-6 w-6 items-center justify-center rounded-full bg-violet-100 text-xs font-bold text-violet-700">2</span> Job Description <span className="text-red-500">*</span></div>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={4} placeholder="Describe the role, responsibilities, and what the candidate will do..." className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
          <div className="sm:col-span-2 lg:col-span-3">
            <label className="block text-xs font-medium text-thb-text-secondary mb-1">Requirements</label>
            <textarea value={form.requirements} onChange={(e) => setForm({ ...form, requirements: e.target.value })} rows={3} placeholder="List required skills, qualifications, certifications..." className="w-full px-3 py-2.5 rounded-lg border border-thb-border text-sm focus:outline-none focus:ring-2 focus:ring-violet-500/20 focus:border-violet-400" />
          </div>
        </div>
        <div className="mt-6 flex flex-col-reverse gap-3 border-t border-slate-200 pt-5 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-xs text-slate-500">Required fields are marked with <span className="font-bold text-red-500">*</span>. You can save a draft before publishing.</p>
          <div className="flex items-center justify-end gap-3">
          <a href="/job-portal" className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 transition-colors">Cancel</a>
          <button onClick={() => handlePublish('draft')} disabled={saving} className="px-4 py-2.5 rounded-lg border border-thb-border text-sm font-medium text-thb-text-secondary hover:bg-slate-50 disabled:opacity-50 transition-colors">{saving ? 'Saving...' : 'Save as Draft'}</button>
          <button onClick={() => handlePublish('open')} disabled={saving} className="px-6 py-2.5 rounded-lg bg-violet-500 text-white text-sm font-medium hover:bg-blue-600 disabled:opacity-50 shadow-sm shadow-violet-500/25 transition-colors">{saving ? 'Publishing...' : 'Preview & Publish'}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
