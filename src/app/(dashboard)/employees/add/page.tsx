'use client';
import { useState } from 'react';
import {
  Icon, Btn, PageHeader, Card, Field, Input, Select, Grid, Section,
  Radio, Check, Dropzone, LockedInput, toast, getAuthHeaders,
} from '@/components/emp-ui';
import '../emp-styles.css';

const ADD_STEPS = ['Personal', 'Contact & Address', 'Job Details', 'Compensation', 'Bank & Statutory', 'Education & Experience', 'Documents', 'Review'];
const DEPARTMENTS = ['Management', 'Operations', 'Quality Assurance', 'Software Development', 'Human Resources', 'Finance'];
const BRANCHES = ['Hyderabad HQ', 'Bengaluru', 'Pune', 'Chennai', 'Remote'];
const DESIGNATIONS = ['Chief People Officer', 'Engineering Manager', 'Operations Manager', 'QA Lead', 'Senior Developer', 'Frontend Developer', 'Backend Developer', 'QA Analyst', 'Automation Engineer', 'Operations Executive', 'Logistics Coordinator'];
const MANAGERS = ['Madhuri N', 'Rohan Kulkarni', 'Priya Sharma', 'Aarav Mehta'];

function AddPersonal() {
  return (<>
    <div className="photo-row">
      <div className="photo"><Icon name="camera" size={22} /></div>
      <div><b>Profile Photo</b>
        <p className="muted xs">JPG or PNG, square, min 200x200px</p>
        <Btn small icon="upload">Upload</Btn>
      </div>
    </div>
    <div className="info-b g mb12">
      <Icon name="idcard" size={15} />
      <div><b>Name must match Aadhaar.</b> Enter the Aadhaar number first — the legal name is fetched and locked. Any later change to name, DOB, PAN, Aadhaar or bank needs HR approval.</div>
    </div>
    <Section title="Identity (as per Aadhaar)"><Grid cols={4}>
      <Field label="Aadhaar Number" req><Input defaultValue="XXXX XXXX 7731" /></Field>
      <Field label="Full Name as per Aadhaar" req span={2} hint="Fetched from Aadhaar · used on letters, payroll & statutory">
        <LockedInput value="SNEHA REDDY" hint="As per Aadhaar · change requires HR approval" />
      </Field>
      <Field label="Verification">
        <div className="locked" style={{ background: '#f0fdf4', borderColor: '#bbf7d0', color: '#15803d', cursor: 'default' }}>
          <Icon name="check" size={13} stroke={3} />Aadhaar verified · OTP
        </div>
      </Field>
    </Grid></Section>
    <Section title="Basic Information"><Grid cols={4}>
      <Field label="Salutation" req><Select options={['Mr.', 'Ms.', 'Mrs.', 'Dr.']} /></Field>
      <Field label="First Name" req hint="From Aadhaar"><LockedInput value="Sneha" /></Field>
      <Field label="Middle Name" hint="From Aadhaar"><LockedInput value="—" /></Field>
      <Field label="Last Name" req hint="From Aadhaar"><LockedInput value="Reddy" /></Field>
      <Field label="Display Name"><Input placeholder="As shown across the app" /></Field>
      <Field label="Date of Birth" req><Input type="date" /></Field>
      <Field label="Gender" req><Select options={['Female', 'Male', 'Non-binary', 'Prefer not to say']} /></Field>
      <Field label="Blood Group"><Select options={['A+', 'A-', 'B+', 'B-', 'O+', 'O-', 'AB+', 'AB-']} /></Field>
      <Field label="Marital Status" req><Select options={['Single', 'Married', 'Divorced', 'Widowed']} /></Field>
      <Field label="Marriage Anniversary"><Input type="date" /></Field>
      <Field label="Nationality" req><Select options={['Indian', 'Other']} defaultValue="Indian" /></Field>
      <Field label="Religion"><Select options={['Prefer not to say', 'Hindu', 'Muslim', 'Christian', 'Sikh', 'Other']} /></Field>
    </Grid></Section>
    <Section title="Family Details" right={<Btn small icon="plus">Add Member</Btn>}><Grid cols={4}>
      <Field label="Father's Name" req><Input /></Field>
      <Field label="Mother's Name"><Input /></Field>
      <Field label="Spouse Name"><Input /></Field>
      <Field label="No. of Children"><Input type="number" defaultValue="0" /></Field>
    </Grid></Section>
    <Section title="Other"><Grid cols={4}>
      <Field label="Physically Challenged"><Radio options={['No', 'Yes']} /></Field>
      <Field label="Languages Known" span={2}><Input placeholder="English, Hindi, Telugu" /></Field>
      <Field label="Hobbies"><Input /></Field>
    </Grid></Section>
  </>);
}

function AddContact() {
  return (<>
    <Section title="Contact"><Grid cols={3}>
      <Field label="Official Email" req hint="Auto-generated on ID creation · not editable"><LockedInput value="sneha.r@marqaitech.com" /></Field>
      <Field label="Personal Email" req><Input /></Field>
      <Field label="Mobile Number" req>
        <div className="row g6">
          <Select options={['+91', '+1', '+44', '+971']} defaultValue="+91" style={{ width: 80 }} />
          <Input />
        </div>
      </Field>
      <Field label="Alternate Mobile"><Input /></Field>
      <Field label="Work Phone / Extension"><Input /></Field>
      <Field label="LinkedIn Profile"><Input placeholder="linkedin.com/in/…" /></Field>
    </Grid></Section>
    <Section title="Current Address"><Grid cols={3}>
      <Field label="Address Line 1" req span={2}><Input /></Field>
      <Field label="Address Line 2"><Input /></Field>
      <Field label="City" req><Input /></Field>
      <Field label="State" req><Select options={['Telangana', 'Karnataka', 'Maharashtra', 'Tamil Nadu', 'Andhra Pradesh']} /></Field>
      <Field label="PIN Code" req><Input /></Field>
      <Field label="Country" req><Select options={['India']} defaultValue="India" /></Field>
      <Field label="Residence Type"><Select options={['Owned', 'Rented', 'Company provided', 'With family']} /></Field>
      <Field label="Staying Since"><Input type="month" /></Field>
    </Grid></Section>
    <Section title="Permanent Address" right={<Check label="Same as current address" def />}>
      <div className="muted sm empty-note">Permanent address will be copied from current address.</div>
    </Section>
    <Section title="Emergency Contact" right={<Btn small icon="plus">Add Another</Btn>}><Grid cols={4}>
      <Field label="Contact Name" req><Input /></Field>
      <Field label="Relationship" req><Select options={['Father', 'Mother', 'Spouse', 'Sibling', 'Friend', 'Other']} /></Field>
      <Field label="Phone" req><Input /></Field>
      <Field label="Email"><Input /></Field>
    </Grid></Section>
  </>);
}

function AddJob() {
  return (<>
    <Section title="Employment"><Grid cols={3}>
      <Field label="Employee ID" req hint="Auto-generated per series · not editable"><LockedInput value="MQ-0049" /></Field>
      <Field label="Date of Joining" req><Input type="date" /></Field>
      <Field label="Employment Type" req><Select options={['Full-time', 'Part-time', 'Contract', 'Intern', 'Consultant']} /></Field>
      <Field label="Employee Category"><Select options={['Staff', 'Worker', 'Trainee', 'Management']} /></Field>
      <Field label="Employment Status" req><Select options={['Probation', 'Confirmed', 'Contract']} defaultValue="Probation" /></Field>
      <Field label="Probation Period" hint="Default from policy"><Select options={['3 months', '6 months', 'No probation']} defaultValue="6 months" /></Field>
      <Field label="Contract End Date" hint="For contract / intern only"><Input type="date" /></Field>
      <Field label="Notice Period (days)"><Input type="number" defaultValue="30" /></Field>
      <Field label="Source of Hire"><Select options={['Referral', 'Job Portal', 'Campus', 'Consultant', 'Direct', 'Rehire']} /></Field>
    </Grid></Section>
    <Section title="Position"><Grid cols={3}>
      <Field label="Legal Entity" req><Select options={['Marqaitech Pvt Ltd', 'Acme Global Inc.']} /></Field>
      <Field label="Branch / Location" req><Select options={BRANCHES} /></Field>
      <Field label="Department" req><Select options={DEPARTMENTS} /></Field>
      <Field label="Sub-department / Team"><Input /></Field>
      <Field label="Designation" req><Select options={DESIGNATIONS} /></Field>
      <Field label="Grade / Level" req><Select options={['L1', 'L2', 'L3', 'L4', 'L5']} /></Field>
      <Field label="Reporting Manager" req><Select options={MANAGERS} /></Field>
      <Field label="Functional Manager"><Select options={MANAGERS} /></Field>
      <Field label="HR Business Partner"><Select options={['Madhuri N']} /></Field>
      <Field label="Cost Center"><Select options={['CC-100 Corporate', 'CC-200 Engineering', 'CC-300 Ops', 'CC-400 QA']} /></Field>
      <Field label="Shift" req><Select options={['General (9:30-18:30)', 'Morning (6-15)', 'Night (21-6)', 'Flexible']} /></Field>
      <Field label="Work Mode"><Select options={['Office', 'Hybrid', 'Remote']} /></Field>
    </Grid></Section>
    <Section title="Policies Assigned"><Grid cols={3}>
      <Field label="Leave Policy" req><Select options={['Standard Leave 2026', 'Intern Leave', 'Contract Leave']} /></Field>
      <Field label="Attendance Policy" req><Select options={['Office - Biometric', 'Hybrid - Geo-fence', 'Remote - Web Check-in']} /></Field>
      <Field label="Holiday Calendar" req><Select options={['India - Telangana', 'India - Karnataka', 'India - Maharashtra']} /></Field>
      <Field label="Weekly Off"><Select options={['Sat, Sun', 'Sun', 'Alternate Sat, Sun']} /></Field>
      <Field label="Expense Policy"><Select options={['Standard', 'Sales / Field', 'Management']} /></Field>
      <Field label="Assets to Issue"><Input placeholder="Laptop, ID card, Access card" /></Field>
    </Grid></Section>
  </>);
}

function AddComp() {
  const comps = [['Basic', '40% of CTC', '20,000', '2,40,000'], ['HRA', '50% of Basic', '10,000', '1,20,000'], ['Special Allowance', 'Balance', '12,050', '1,44,600'], ['Employer PF', '12% of Basic (capped)', '1,800', '21,600'], ['Gratuity', '4.81% of Basic', '962', '11,544']];
  return (<>
    <Section title="Salary Structure"><Grid cols={4}>
      <Field label="Pay Group" req><Select options={['Monthly - India', 'Hourly', 'Stipend']} /></Field>
      <Field label="Salary Template" req><Select options={['Standard CTC', 'Intern Stipend', 'Contract Flat']} defaultValue="Standard CTC" /></Field>
      <Field label="Annual CTC" req><Input defaultValue="5,37,744" /></Field>
      <Field label="Effective From" req><Input type="date" /></Field>
      <Field label="Payment Mode" req><Select options={['Bank Transfer', 'Cheque', 'Cash']} defaultValue="Bank Transfer" /></Field>
      <Field label="Variable Pay (%)"><Input type="number" placeholder="0" /></Field>
      <Field label="Joining Bonus"><Input placeholder="0" /></Field>
      <Field label="Retention Bonus"><Input placeholder="0" /></Field>
    </Grid></Section>
    <Section title="Component Breakup" sub="Calculated from the selected template">
      <table className="diff comp">
        <thead><tr><th>Component</th><th>Calculation</th><th style={{ textAlign: 'right' }}>Monthly</th><th style={{ textAlign: 'right' }}>Annual</th></tr></thead>
        <tbody>
          {comps.map(c => <tr key={c[0]}><td className="strong">{c[0]}</td><td className="muted">{c[1]}</td><td className="mono r">{c[2]}</td><td className="mono r">{c[3]}</td></tr>)}
          <tr className="tot"><td>Total CTC</td><td /><td className="mono r">44,812</td><td className="mono r">5,37,744</td></tr>
        </tbody>
      </table>
    </Section>
    <Section title="Statutory Applicability"><div className="row g24 wrap">
      <Check label="PF applicable" def /><Check label="ESI applicable" /><Check label="Professional Tax" def />
      <Check label="LWF applicable" /><Check label="TDS applicable" def /><Check label="NPS opted" />
    </div></Section>
  </>);
}

function AddBank() {
  return (<>
    <Section title="Bank Account (Salary)"><Grid cols={3}>
      <Field label="Account Holder Name" req hint="Must match Aadhaar name"><Input defaultValue="SNEHA REDDY" /></Field>
      <Field label="Bank Name" req><Select options={['HDFC Bank', 'ICICI Bank', 'State Bank of India', 'Axis Bank', 'Kotak Mahindra']} /></Field>
      <Field label="Account Type" req><Select options={['Savings', 'Current', 'Salary']} defaultValue="Salary" /></Field>
      <Field label="Account Number" req><Input /></Field>
      <Field label="Confirm Account Number" req><Input /></Field>
      <Field label="IFSC Code" req hint="Branch auto-filled from IFSC"><Input /></Field>
      <Field label="Branch Name"><Input readOnly className="inp ro" placeholder="Auto-filled" /></Field>
      <Field label="UPI ID"><Input /></Field>
    </Grid></Section>
    <Section title="Identity & Statutory"><Grid cols={3}>
      <Field label="PAN Number" req><Input placeholder="ABCDE1234F" /></Field>
      <Field label="Aadhaar Number" req hint="Captured in Personal step"><LockedInput value="XXXX XXXX 7731" /></Field>
      <Field label="Name as per Aadhaar"><LockedInput value="SNEHA REDDY" /></Field>
      <Field label="UAN (PF)" hint="If previously employed"><Input /></Field>
      <Field label="Previous PF Number"><Input /></Field>
      <Field label="ESI Number"><Input /></Field>
      <Field label="Passport Number"><Input /></Field>
      <Field label="Passport Expiry"><Input type="date" /></Field>
      <Field label="Driving License"><Input /></Field>
      <Field label="Tax Regime" req><Radio options={['New Regime', 'Old Regime']} /></Field>
    </Grid></Section>
    <Section title="PF Nominee" right={<Btn small icon="plus">Add Nominee</Btn>}><Grid cols={4}>
      <Field label="Nominee Name"><Input /></Field>
      <Field label="Relationship"><Select options={['Spouse', 'Father', 'Mother', 'Child']} /></Field>
      <Field label="Date of Birth"><Input type="date" /></Field>
      <Field label="Share (%)"><Input type="number" defaultValue="100" /></Field>
    </Grid></Section>
  </>);
}

function AddEdu() {
  return (<>
    <Section title="Education" right={<Btn small icon="plus">Add Qualification</Btn>}>
      <div className="rep-row"><Grid cols={6}>
        <Field label="Qualification" req><Select options={['10th', '12th', 'Diploma', "Bachelor's", "Master's", 'PhD']} defaultValue="Bachelor's" /></Field>
        <Field label="Specialization"><Input defaultValue="B.Tech - CSE" /></Field>
        <Field label="Institute / University" span={2}><Input defaultValue="JNTU Hyderabad" /></Field>
        <Field label="Year of Passing"><Input defaultValue="2024" /></Field>
        <Field label="Score (% / CGPA)"><Input defaultValue="8.2" /></Field>
      </Grid><Icon name="trash" size={15} className="rep-del" /></div>
      <div className="rep-row"><Grid cols={6}>
        <Field label="Qualification" req><Select options={['10th', '12th', 'Diploma', "Bachelor's", "Master's", 'PhD']} defaultValue="12th" /></Field>
        <Field label="Specialization"><Input defaultValue="MPC" /></Field>
        <Field label="Institute / Board" span={2}><Input defaultValue="Board of Intermediate Education, TS" /></Field>
        <Field label="Year of Passing"><Input defaultValue="2020" /></Field>
        <Field label="Score (% / CGPA)"><Input defaultValue="92%" /></Field>
      </Grid><Icon name="trash" size={15} className="rep-del" /></div>
    </Section>
    <Section title="Previous Employment" right={<Btn small icon="plus">Add Employer</Btn>}>
      <div className="rep-row"><Grid cols={4}>
        <Field label="Company Name"><Input /></Field>
        <Field label="Designation"><Input /></Field>
        <Field label="From"><Input type="month" /></Field>
        <Field label="To"><Input type="month" /></Field>
        <Field label="Last Drawn CTC"><Input /></Field>
        <Field label="Reason for Leaving"><Input /></Field>
        <Field label="Reference Name"><Input /></Field>
        <Field label="Reference Contact"><Input /></Field>
      </Grid><Icon name="trash" size={15} className="rep-del" /></div>
      <Grid cols={4}>
        <Field label="Total Experience (yrs)"><Input defaultValue="0" /></Field>
        <Field label="Relevant Experience (yrs)"><Input defaultValue="0" /></Field>
        <Field label="Background Verification"><Select options={['Not initiated', 'Initiated', 'Cleared', 'Discrepancy']} /></Field>
        <Field label="BGV Agency"><Input /></Field>
      </Grid>
    </Section>
    <Section title="Skills & Certifications"><Grid cols={2}>
      <Field label="Skills"><Input placeholder="Type and press Enter" /></Field>
      <Field label="Certifications"><Input placeholder="e.g. ISTQB Foundation, AWS CCP" /></Field>
    </Grid></Section>
  </>);
}

function AddDocs() {
  const docs = [['Offer Letter (signed)', true, 'Uploaded'], ['PAN Card', true, 'Uploaded'], ['Aadhaar Card', true, ''], ['Educational Certificates', true, ''], ['Relieving Letter', false, ''], ['Last 3 Payslips', false, ''], ['Passport Photo', true, 'Uploaded'], ['Address Proof', true, '']];
  return (<>
    <Section title="Required Documents" sub="Mandatory documents must be uploaded before activation">
      <div className="doc-grid">
        {docs.map(([d, req, st]: any) => (
          <div key={d} className={`doc ${st ? 'ok' : ''}`}>
            <span className="ic-sq"><Icon name={st ? 'check' : 'file'} size={15} /></span>
            <div className="f1">
              <b>{d}{req && <em className="req">*</em>}</b>
              <span className="muted xs">{st ? 'file_2026.pdf · 240 KB' : 'Not uploaded'}</span>
            </div>
            <Btn small icon={st ? 'eye' : 'upload'}>{st ? 'View' : 'Upload'}</Btn>
          </div>
        ))}
      </div>
    </Section>
    <Section title="Other Documents"><Dropzone /></Section>
  </>);
}

function AddReview() {
  const blocks = [
    ['Personal', [['Name (Aadhaar)', 'Ms. SNEHA REDDY'], ['Official Email', 'sneha.r@marqaitech.com'], ['Date of Birth', '14 Apr 2001'], ['Gender', 'Female'], ['Marital Status', 'Single']]],
    ['Job', [['Employee ID', 'MQ-0049'], ['Department', 'Operations'], ['Designation', 'Operations Executive'], ['Reporting Manager', 'Rohan Kulkarni'], ['Date of Joining', '02 Dec 2026'], ['Branch', 'Hyderabad HQ']]],
    ['Compensation', [['Annual CTC', '5,37,744'], ['Template', 'Standard CTC'], ['Payment Mode', 'Bank Transfer']]],
    ['Bank & Statutory', [['Bank', 'HDFC Bank · XXXX 4521'], ['PAN', 'ABCDE1234F'], ['Tax Regime', 'New Regime']]],
  ];
  return (<>
    <div className="review">
      {blocks.map(([t, kv]: any) => (
        <div key={t} className="rv">
          <div className="row jb">
            <h4>{t}</h4>
            <Btn small variant="ghost" icon="edit">Edit</Btn>
          </div>
          <dl>
            {kv.map(([k, v]: any) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
          </dl>
        </div>
      ))}
    </div>
    <Section title="On Creation"><div className="stack g10">
      <Check label="Create official mailbox, ESS login & biometric ID" def />
      <Check label="Send welcome email with ESS login credentials" def />
      <Check label="Trigger onboarding checklist (IT, Admin, Finance)" def />
      <Check label="Generate appointment letter from template" />
      <Check label="Add to payroll from joining month" def />
    </div></Section>
  </>);
}

const BODIES = [AddPersonal, AddContact, AddJob, AddComp, AddBank, AddEdu, AddDocs, AddReview];

export default function AddEmployeePage() {
  const [step, setStep] = useState(0);
  const Body = BODIES[step];

  const create = async () => {
    try {
      await fetch('/api/employees', {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ step: 'review' }),
      });
    } catch { /* noop */ }
    toast('Employee MQ-0049 created · welcome email queued');
  };

  return (
    <div className="content-in">
      <PageHeader icon="userPlus" title="Add Employee"
        sub="Create a new employee record — complete each section and submit for activation"
        actions={<><Btn icon="upload">Import from Offer</Btn><Btn>Save Draft</Btn></>} />
      <div className="wiz">
        <div className="wiz-nav card">
          {ADD_STEPS.map((s, i) => (
            <div key={s} className={`wz ${i === step ? 'on' : ''} ${i < step ? 'done' : ''}`} onClick={() => setStep(i)}>
              <span>{i < step ? <Icon name="check" size={12} stroke={3} /> : i + 1}</span>
              <div><b>{s}</b><small>{i < step ? 'Completed' : i === step ? 'In progress' : 'Pending'}</small></div>
            </div>
          ))}
          <div className="wz-prog">
            <div className="row jb xs muted">
              <span>Profile completion</span>
              <b>{Math.round(step / 7 * 100)}%</b>
            </div>
            <div className="bar"><i style={{ width: `${step / 7 * 100}%` }} /></div>
          </div>
        </div>
        <Card>
          <div className="wiz-h">
            <span className="muted xs">STEP {step + 1} OF {ADD_STEPS.length}</span>
            <h2>{ADD_STEPS[step]}</h2>
          </div>
          <div className="wiz-body" key={step}><Body /></div>
          <div className="ffoot">
            <Btn icon="left" disabled={step === 0} onClick={() => setStep(Math.max(0, step - 1))}>Previous</Btn>
            <div className="row g8">
              <Btn>Save Draft</Btn>
              {step < 7 ? (
                <Btn variant="primary" onClick={() => setStep(step + 1)}>Save & Continue<Icon name="right" size={14} /></Btn>
              ) : (
                <Btn variant="primary" icon="check" onClick={create}>Create Employee</Btn>
              )}
            </div>
          </div>
        </Card>
      </div>
    </div>
  );
}
