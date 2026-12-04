<template>
  <div class="min-h-screen flex flex-col bg-slate-950 text-slate-100">
    <CommonAppHeader />
    <main class="flex-1 w-full max-w-2xl mx-auto px-4 py-6">
      <slot />
    </main>
  </div>
</template>
