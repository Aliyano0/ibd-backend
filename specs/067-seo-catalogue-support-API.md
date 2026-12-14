# 067: API changes

No new endpoints, no migration.

| Endpoint | Change |
|---|---|
| `PUT /categories/:id`, `PUT /products/:id` | A `slug` different from the current one → `400` "The web address (slug) cannot be changed after creation…". The same slug, or none, is accepted. A new `name` leaves the slug alone |
| `GET /products` | Products with equal sort values are ordered by `id`, so pages never repeat or skip one |
| `GET /categories/tree-view` | `_count.productCategories` counts active products only; with `includeInactive` it counts all |
| `POST` and `PUT /admin/campaigns` | `category` and `brand` are reserved slugs |
