# 063: API, delivery prices by region

All paths are under `/api/v1`. The switch is the feature `regionalDelivery` (`PATCH /admin/features/regionalDelivery`).

Region codes: `KARACHI`, `SINDH` (outside Karachi), `PUNJAB`, `KPK`, `BALOCHISTAN`, `ISLAMABAD`, `AJK`, `GB`.

## GET /shipping-methods (public, cached)

```json
{
  "regionalDelivery": true,
  "shippingMethods": [
    {
      "id": "…", "code": "standard", "baseCost": 400, "conditionalCost": 400, "freeShippingThreshold": 4500,
      "duration": "2-4 business days", "karachiOnly": false, "offeredInKarachi": true,
      "rates": [
        { "region": "PUNJAB", "isActive": true, "charge": 600, "freeShippingThreshold": null, "duration": "4-6 business days" }
      ]
    }
  ]
}
```

The method's own fields are Karachi's prices. Only active rates are listed. `GET /shipping-methods/admin/all` (admin) lists
every method and rate, and adds `missingRegions`: the regions no active method delivers to.

## PUT /shipping-methods/admin/:id/rates (admin only)

Replaces the method's charges outside Karachi. A region left out is not offered.

```json
{ "rates": [{ "region": "PUNJAB", "isActive": true, "charge": 600, "freeShippingThreshold": null, "duration": "4-6 business days" }] }
```

`charge` 0 to 100,000; `freeShippingThreshold` above 0 up to 1,000,000, or null for no free delivery; `duration` 3 to 100
characters; each region once; `KARACHI` refused. A Karachi-only method accepts only an empty list.

Create and update of a method also accept `karachiOnly` and `offeredInKarachi`.

## POST /orders/quote and the staff quote

Optional `destination: { "state": "Punjab", "city": "Lahore" }`. With the switch on and no readable province the answer has
`deliveryPending: true`, `shipping: null` and goods-only totals.

## Orders

Request bodies are unchanged, except that `state` is optional on a manual order. Answers add `shippingRegion` (null when the
order was priced without regions). Resuming a saved checkout adds `revalidated.deliveryPending`.

## Errors (400)

| Code | When |
|---|---|
| `DELIVERY_REGION_REQUIRED` | Switch on, and the order's province is missing or cannot be read |
| `DELIVERY_NOT_AVAILABLE` | The method is not offered in the region; or rates sent for a Karachi-only method |
| `DELIVERY_REGIONS_INCOMPLETE` | Turning the switch on, or a change while it is on, would leave a region with no method. Nothing is saved |
