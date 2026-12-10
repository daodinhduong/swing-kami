const PUBLIC_PATHS = new Set(['/', '/login', '/register'])

export default defineNuxtRouteMiddleware(async (to) => {
  const { user, initialized, fetchMe } = useAuth()

  if (!initialized.value) {
    await fetchMe()
  }

  const isDevRoute = to.path.startsWith('/dev')
  const isPublic = PUBLIC_PATHS.has(to.path) || isDevRoute

  if (!isPublic && !user.value) {
    return navigateTo({
      path: '/login',
      query: { redirect: to.fullPath },
    })
  }

  if ((to.path === '/login' || to.path === '/register') && user.value) {
    return navigateTo('/analyze', { replace: true })
  }
})
