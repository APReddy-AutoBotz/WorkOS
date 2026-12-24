import {reviewPath,reviewId,rememberSignInDestination} from '../services/teamsReturn';
import React, { useState, useEffect, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { motion } from 'motion/react';
import { authService } from '../services/authService';
import { UserAccount, UserRole } from '../types';
import { LogIn, Users, Shield, Briefcase, Globe, Info, UserCheck, LockKeyhole, Database, Clock3, KeyRound } from 'lucide-react';
import { DataStorage, STORAGE_KEYS } from '../services/storage';
import { NoticeBanner } from '../components/ui/NoticeBanner';
import { isDemoFallbackAllowed } from '../services/apiClient';
import { applyRuntimeBrand, productConfig } from '../config/productConfig';
import { frontendEnv } from '../config/frontendEnvironment';
import { ProductionLogin } from './ProductionLogin';

const roles: { role: UserRole; icon: any; color: string; desc: string }[] = [
  { role: 'Admin', icon: Shield, color: 'text-purple-600 bg-purple-50', desc: 'Full system control, settings, and high-level audits.' },
  { role: 'HR', icon: Users, color: 'text-blue-600 bg-blue-50', desc: 'Employee data management and workforce reports.' },
  { role: 'CountryDirector', icon: Globe, color: 'text-orange-600 bg-orange-50', desc: 'Regional oversight and consultant mapping.' },
  { role: 'ProjectManager', icon: Briefcase, color: 'text-emerald-600 bg-emerald-50', desc: 'Project health, PM-scoped allocations, and approvals.' },
  { role: 'TeamLead', icon: UserCheck, color: 'text-cyan-600 bg-cyan-50', desc: 'Team-level visibility and operational tracking.' },
  { role: 'Employee', icon: Users, color: 'text-slate-600 bg-slate-50', desc: 'Personal timesheets and own allocation view.' },
];

export const Login = () => {
  const [,refreshBrand] = useState(0);
  const [ready,setReady] = useState(false);
  const [brandGatewayError,setBrandGatewayError] = useState(false);
  const onReady = React.useCallback(() => setReady(true),[]);
  // Either response can arrive first. Only a verified sign-in path unlocks one retry.
  const retryBrand = ready && brandGatewayError;
  React.useLayoutEffect(() => {
    const controller = new AbortController();
    const {signal} = controller;
    if (!retryBrand) {
      applyRuntimeBrand();
      refreshBrand(v => v+1);
    }
    void fetch('/api/organization-setup/login-brand',{signal,credentials:'omit',redirect:'error',cache:'no-store'})
      .then(response => {
        if (!signal.aborted && !retryBrand && (response.status === 502 || response.status === 504))
          setBrandGatewayError(true);
        return response.ok ? response.json() : null;
      })
      .then(brand => {
        if (!signal.aborted && brand) { applyRuntimeBrand(brand); refreshBrand(v => v+1); }
      }).catch(() => {});
    return () => controller.abort();
  },[retryBrand]);
  return frontendEnv.VITE_APP_MODE === 'production' ? <ProductionLogin onReady={onReady} /> : <LocalLogin />;
};

const LocalLogin = () => {
  const navigate = useNavigate();
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [selectedRole, setSelectedRole] = useState<UserRole | undefined>(undefined);
  const [loading, setLoading] = useState(false);
  const [employees, setEmployees] = useState<any[]>([]);
  const [account, setAccount] = useState<UserAccount | undefined>(undefined);
  const [loginError, setLoginError] = useState('');
  const logoutUnconfirmed = new URLSearchParams(useLocation().search).get('logout') === 'unconfirmed';
  const [entraEnabled, setEntraEnabled] = useState(false);
  const showDemoShortcuts = isDemoFallbackAllowed();

  useEffect(() => {
    // Login is a public route. Do not call protected employee APIs here, because
    // production/API mode correctly returns 401 before authentication.
    if (showDemoShortcuts) {
      DataStorage.initialize();
      setEmployees(DataStorage.get(STORAGE_KEYS.EMPLOYEES, []));
    }
    authService.getEntraLoginConfig().then(config => setEntraEnabled(Boolean(config.enabled)));
    const params = new URLSearchParams(window.location.search);
    const error = params.get('error');
    if (error) {
      setLoginError(error.startsWith('entra') ? 'Microsoft Entra sign-in could not be completed. Check company identity mapping and try again.' : 'Login failed.');
    }
  }, []);

  useEffect(() => {
    const found = identifier ? authService.getAccountByIdentifier(identifier) : undefined;
    setAccount(found);
    if (found) {
      setSelectedRole(current => current && found.roles.includes(current) ? current : found.primaryRole);
    } else {
      setSelectedRole(undefined);
    }
  }, [identifier]);

  const allowedRoleCards = useMemo(() => {
    if (!account) return [];
    return roles.filter(role => account.roles.includes(role.role));
  }, [account]);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setLoginError('');
    const session = await authService.login(identifier, password, selectedRole);
    if (session) {
      navigate(reviewPath(reviewId(window.location.search)));
    } else {
      setLoginError('Login failed. Check your username, password, and assigned role.');
    }
    setLoading(false);
  };

  const selectDemoUser = (emp: any, role: UserRole) => {
    if (!emp) return;
    const found = authService.getAccountByIdentifier(emp.email);
    setIdentifier(found?.userName || emp.email);
    setPassword('');
    setSelectedRole(role);
  };

  const startEntraLogin = () => {
    const params = new URLSearchParams();
    if (selectedRole) params.set('role', selectedRole);
    rememberSignInDestination();
    params.set('returnTo', '/');
    window.location.href = `/api/auth/entra/start?${params.toString()}`;
  };

  return (
    <div className="min-h-screen bg-bg-secondary relative overflow-hidden flex items-center justify-center p-4 sm:p-6">
      <div
        className="absolute inset-0 bg-cover bg-center opacity-[0.18]"
        style={{ backgroundImage: "url('/login-workspace-bg.svg')" }}
        aria-hidden="true"
      />
      <div className="absolute inset-0 bg-gradient-to-br from-white via-white/90 to-[#e8f1f4]/80" aria-hidden="true" />
      <div className="absolute inset-y-0 left-0 w-[54vw] bg-gradient-to-r from-white via-white/72 to-transparent" aria-hidden="true" />

      <div className="relative z-10 max-w-6xl w-full grid grid-cols-1 lg:grid-cols-[0.88fr_1fr] gap-6 items-stretch">
        <section className="bg-slate-dark/95 text-white rounded-3xl border border-white/10 shadow-xl overflow-hidden flex flex-col relative">
          <div
            className="absolute inset-0 bg-cover bg-center opacity-[0.08]"
            style={{ backgroundImage: "url('/login-workspace-bg.svg')" }}
            aria-hidden="true"
          />
          <div className="absolute inset-0 bg-gradient-to-br from-slate-dark via-slate-dark/96 to-[#002a4b]/96" aria-hidden="true" />
          <div className="bg-white px-8 py-5 border-b border-border-light">
            <img src={productConfig.logoUrl} alt={productConfig.productName} className="h-10 w-auto object-contain" />
          </div>

          <div className="relative p-8 flex-1 flex flex-col justify-between">
            <div>
              <div className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-white/70">
                <LockKeyhole size={13} className="text-primary" />
                Authorized {productConfig.productName} Access
              </div>

              <div className="mt-8">
                <p className="text-[10px] font-bold uppercase tracking-[0.18em] text-primary">{productConfig.productName} Professional Services Operations</p>
                <h1 className="mt-3 text-2xl sm:text-3xl font-black tracking-tight leading-tight">
                  Professional-services operations workspace
                </h1>
                <p className="mt-4 text-sm leading-6 text-white/60 max-w-md">
                  Use this system for employee capacity, client/project assignments, utilization reporting, timesheet governance, and audit review.
                </p>
              </div>

              <div className="mt-8 space-y-3">
                {[
                  { icon: Users, label: 'People data', text: `Employees, roles, ${productConfig.terminology.regionalOwner} mappings, and active assignments.` },
                  { icon: Briefcase, label: 'Delivery data', text: 'Clients, projects, allocations, PM ownership, and project staffing.' },
                  { icon: Database, label: 'Audit data', text: 'Timesheet approvals, master-data changes, imports, exports, and governance events.' },
                ].map(item => (
                  <div key={item.label} className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex gap-3">
                    <div className="mt-0.5 h-9 w-9 rounded-xl bg-white/5 border border-white/10 flex items-center justify-center text-primary">
                      <item.icon size={17} />
                    </div>
                    <div>
                      <p className="text-xs font-black uppercase tracking-widest">{item.label}</p>
                      <p className="text-[11px] leading-5 text-white/50 mt-1">{item.text}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-8 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
              <div className="flex items-center gap-2 text-primary">
                <Clock3 size={14} />
                <p className="text-[10px] font-bold uppercase tracking-widest">Access note</p>
              </div>
              <p className="mt-2 text-[11px] leading-5 text-white/55">
                Access is role based. Test identities are available only in explicit test mode; production requires named accounts and governed identity configuration.
              </p>
            </div>
          </div>
        </section>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          className="bg-white border border-border-light p-6 sm:p-8 lg:p-10 rounded-3xl shadow-xl relative overflow-hidden"
        >
          <div className="relative z-10">
            <div className="mb-7 flex items-start justify-between gap-4">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-primary">Sign in</p>
                <h2 className="text-2xl font-black text-heading mt-2">{productConfig.productName} workspace access</h2>
                <p className="text-gray-400 text-sm mt-2">Use your assigned username and password.</p>
              </div>
              <div className="hidden sm:flex h-11 w-11 rounded-2xl bg-primary-soft text-primary-strong items-center justify-center">
                <Shield size={20} />
              </div>
            </div>

            <form onSubmit={handleLogin} className="space-y-6">
              {logoutUnconfirmed && <NoticeBanner type="warning" title="Signed out on this device"
                message="Server sign-out could not be confirmed. Your server session may remain active until it expires." />}
              {loginError && (
                <NoticeBanner
                  type="danger"
                  title="Authentication"
                  message={loginError}
                  onClose={() => setLoginError('')}
                />
              )}

              <div>
                <label htmlFor="login-identifier" className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Username</label>
                <div className="relative">
                  <input
                    id="login-identifier"
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Username, employee ID, or work email"
                    className="w-full bg-slate-50 border border-border-light rounded-xl py-3.5 px-4 text-sm font-medium outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all"
                    required
                    autoComplete="username"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-300">
                    <Users size={18} />
                  </div>
                </div>
                {account && (
                  <p className="mt-2 text-[10px] text-gray-400 font-medium">
                    Signing in as {account.displayName}. Assigned roles: {account.roles.join(', ')}.
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="login-password" className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Password</label>
                <div className="relative">
                  <input
                    id="login-password"
                    type="password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Password"
                    className="w-full bg-slate-50 border border-border-light rounded-xl py-3.5 px-4 text-sm font-medium outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all"
                    required
                    autoComplete="current-password"
                  />
                  <div className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-300">
                    <Shield size={18} />
                  </div>
                </div>
                {showDemoShortcuts && (
                  <p className="mt-2 text-[10px] text-gray-400 font-medium">Test accounts require an explicitly supplied test password. Production uses named accounts and governed server-side password policy.</p>
                )}
              </div>

              {allowedRoleCards.length > 1 && (
                <div>
                  <label className="block text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2">Access Role</label>
                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                    {allowedRoleCards.map((r) => (
                      <button
                        key={r.role}
                        type="button"
                        onClick={() => setSelectedRole(r.role)}
                        className={`p-3 rounded-xl flex items-center justify-center gap-2 transition-all border text-[10px] font-bold uppercase tracking-widest ${
                          selectedRole === r.role
                            ? 'border-primary bg-primary-soft/50 text-primary-strong shadow-sm'
                            : 'border-border-light hover:border-gray-300 bg-white text-gray-400'
                        }`}
                        title={r.desc}
                      >
                        <r.icon size={16} />
                        {r.role}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full bg-slate-dark text-white rounded-xl py-3.5 font-bold text-sm tracking-wide shadow-xl shadow-slate-900/10 hover:bg-black transition-all flex items-center justify-center gap-2 group"
              >
                {loading ? 'Authenticating...' : 'Open Workspace'}
                <LogIn size={18} className="group-hover:translate-x-1 transition-transform" />
              </button>
              {entraEnabled && (
                <button
                  type="button"
                  onClick={startEntraLogin}
                  className="flex w-full items-center justify-center gap-2 rounded-xl border border-border-light bg-white py-3.5 text-sm font-bold text-heading transition-all hover:border-primary/40 hover:bg-primary-soft/30"
                >
                  <KeyRound size={18} className="text-primary" />
                  Continue with Microsoft Entra
                </button>
              )}
            </form>

            {showDemoShortcuts && (
            <div className="mt-8 pt-6 border-t border-border-light">
              <div className="flex items-center gap-2 mb-4 text-primary">
                <Info size={14} />
                <span className="text-[10px] font-bold uppercase tracking-widest">Test account shortcuts</span>
              </div>
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
                <button
                  onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'ADMIN-1'), 'Admin')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">Admin-1</p>
                  <p className="text-[9px] text-gray-400 truncate">admin-1 / password required</p>
                </button>
                <button
                   onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'EMP-1'), 'Employee')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">Emp-1</p>
                  <p className="text-[9px] text-gray-400 truncate">emp-1 / password required</p>
                </button>
                 <button
                   onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'CD-1'), 'CountryDirector')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">CD-1</p>
                  <p className="text-[9px] text-gray-400 truncate">cd-1 / password required</p>
                </button>
                 <button
                   onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'PM-1'), 'ProjectManager')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">PM-1</p>
                  <p className="text-[9px] text-gray-400 truncate">pm-1 / password required</p>
                </button>
                 <button
                   onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'EMP-12'), 'Employee')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">Emp-12</p>
                  <p className="text-[9px] text-gray-400 truncate">multi-project test account</p>
                </button>
                 <button
                   onClick={() => selectDemoUser(employees.find(e => e.employeeId === 'HR-1'), 'HR')}
                  className="text-left p-3 rounded-xl border border-border-light hover:border-primary/30 hover:bg-primary-soft/30 transition-colors"
                >
                  <p className="text-[10px] font-bold text-heading">HR-1</p>
                  <p className="text-[9px] text-gray-400 truncate">hr-1 / password required</p>
                </button>
              </div>
            </div>
            )}
          </div>
        </motion.div>
      </div>
    </div>
  );
};
