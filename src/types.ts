export const MAX_GROUP_IMAGES = 2;

export interface OrderGroupImage {
  id: string;
  name: string;
  previewUrl: string;
}

/**
 * A group of images for a single order. The order number is both the name of
 * the group and the name of the order itself.
 */
export interface OrderGroup {
  orderNumber: string;
  images: OrderGroupImage[];
  createdAt: number;
}

export type AppView = "upload" | "assign" | "dashboard";
