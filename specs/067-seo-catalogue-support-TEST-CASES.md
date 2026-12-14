# 067: Test cases

`tests/integration/seo-support.db.test.ts`, local test database only.

| # | Step | Expected | Result |
|---|---|---|---|
| 1 | 29 active products with the same creation time, pages of 24, each of six sorts | Every product once | ✅ |
| 2 | Category tree with one hidden product among 30 | Count 29 | ✅ |
| 3 | Category: new slug / same slug with a new name | 400 / 200, slug unchanged | ✅ |
| 4 | Product: new slug / same slug with a new name | 400 / 200, slug unchanged | ✅ |
| 5 | Reserved names | `category` and `brand` are in the list | ✅ |
