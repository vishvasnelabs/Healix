export function shippingFee(order) {
  return order.shipping.cost + order.weight * 2;
}
