export default function ScheduleInterviewLoading() {
  return (
    <main aria-label="Loading schedule interview" aria-busy="true" className="mx-auto w-full max-w-[1440px] animate-pulse px-4 py-5 sm:px-6">
      <div className="mb-5 h-4 w-72 rounded bg-slate-200" />
      <div className="mb-6 flex items-start justify-between gap-4 border-b border-slate-200 pb-5">
        <div className="space-y-2">
          <div className="h-8 w-64 rounded bg-slate-200" />
          <div className="h-4 w-[min(28rem,70vw)] rounded bg-slate-100" />
        </div>
        <div className="h-7 w-24 rounded-full bg-slate-100" />
      </div>
      <div className="mb-6 flex gap-3">
        {[1, 2, 3, 4].map((step) => <div key={step} className="h-7 w-24 rounded bg-slate-100" />)}
      </div>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_280px]">
        <div className="space-y-5">
          {[1, 2, 3].map((section) => (
            <section key={section} className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-4 h-5 w-44 rounded bg-slate-200" />
              <div className="h-9 w-full rounded-lg bg-slate-100" />
              <div className="mt-3 space-y-2">
                <div className="h-11 rounded-lg bg-slate-50" />
                <div className="h-11 rounded-lg bg-slate-50" />
              </div>
            </section>
          ))}
        </div>
        <aside className="hidden space-y-3 lg:block">
          <div className="h-40 rounded-xl border border-slate-200 bg-white" />
          <div className="h-44 rounded-xl border border-slate-200 bg-white" />
        </aside>
      </div>
    </main>
  );
}
