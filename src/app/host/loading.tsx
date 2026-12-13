export default function HostLoading() {
  return (
    <div className="min-h-screen bg-canvas flex flex-col justify-between text-brand animate-in fade-in duration-200">
      {/* Floating Island Header Skeleton */}
      <div className="w-full px-4 sm:px-6 pt-3 sm:pt-4 z-20">
        <div className="max-w-5xl mx-auto rounded-2xl border border-line bg-white/90 backdrop-blur-md px-5 sm:px-6 py-3.5 shadow-sm flex items-center justify-between">
          <div className="h-4 w-28 bg-[#ede8dc] rounded-full animate-pulse" />
          <div className="h-8 w-28 bg-[#ede8dc] rounded-lg animate-pulse" />
          <div className="h-6 w-24 bg-[#ede8dc] rounded-full animate-pulse" />
        </div>
      </div>

      {/* Main Container Skeleton */}
      <main className="flex-1 flex items-center justify-center p-4 sm:p-6 lg:p-8">
        <div className="w-full max-w-4xl bg-white rounded-3xl shadow-xl border border-[#e6e0d4] overflow-hidden grid grid-cols-1 lg:grid-cols-12 min-h-[500px]">
          {/* Left Hero */}
          <div className="lg:col-span-5 bg-gradient-to-br from-brand to-[#164438] p-8 text-white flex flex-col justify-between">
            <div className="space-y-4">
              <div className="h-6 w-36 bg-white/20 rounded-full animate-pulse" />
              <div className="h-8 w-4/5 bg-white/20 rounded-xl animate-pulse" />
              <div className="h-4 w-full bg-white/10 rounded-lg animate-pulse" />
              <div className="h-4 w-3/4 bg-white/10 rounded-lg animate-pulse" />
            </div>
            <div className="space-y-3 my-8">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="flex items-center gap-3">
                  <div className="w-5 h-5 rounded-full bg-white/20 animate-pulse shrink-0" />
                  <div className="h-3.5 w-48 bg-white/10 rounded animate-pulse" />
                </div>
              ))}
            </div>
            <div className="h-16 w-full bg-white/10 rounded-2xl animate-pulse" />
          </div>

          {/* Right Form Card */}
          <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col justify-center space-y-6">
            <div className="flex flex-col items-center text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-brand/10 animate-pulse mb-1" />
              <div className="h-7 w-48 bg-[#ede8dc] rounded-xl animate-pulse" />
              <div className="h-4 w-64 bg-[#ede8dc] rounded-lg animate-pulse" />
            </div>
            <div className="space-y-4 max-w-sm mx-auto w-full pt-4">
              <div className="h-11 w-full bg-[#f4efe4] rounded-xl animate-pulse" />
              <div className="h-11 w-full bg-brand/20 rounded-xl animate-pulse" />
            </div>
          </div>
        </div>
      </main>

      <div className="h-8" />
    </div>
  );
}
