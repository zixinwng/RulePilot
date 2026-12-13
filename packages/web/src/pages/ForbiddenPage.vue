<template>
  <div class="page narrow">
    <section class="panel forbidden">
      <p class="eyebrow">403</p>
      <h1>当前角色无权访问此页面</h1>
      <p class="muted">
        页面仍保持只读安全。请联系 tenant_admin 调整成员角色，或返回运营台继续查看可访问的规则与发布信息。
      </p>
      <RouterLink class="button-link" to="/workbench">返回运营台</RouterLink>
    </section>
  </div>
</template>
