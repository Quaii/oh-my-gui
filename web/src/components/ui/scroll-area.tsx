import * as React from 'react';
import {cn} from 'cn';
import {ScrollArea as ScrollAreaPrimitive} from 'radix-ui';
type ScrollAreaProps = React.ComponentProps<typeof ScrollAreaPrimitive.Root> & {
  viewportRef?: React.Ref<HTMLDivElement>;
  viewportClassName?: string;
  viewportTabIndex?: number;
};

function ScrollArea({className, children, viewportRef, viewportClassName, viewportTabIndex, ...props}: ScrollAreaProps) {
  return <ScrollAreaPrimitive.Root data-slot="scroll-area" type="auto" className={cn('relative overflow-hidden', className)} {...props}>
    <ScrollAreaPrimitive.Viewport ref={viewportRef} tabIndex={viewportTabIndex} data-slot="scroll-area-viewport" className={cn('size-full rounded-[inherit] outline-none focus-visible:ring-2 focus-visible:ring-foreground/15', viewportClassName)}>
      {children}
    </ScrollAreaPrimitive.Viewport>
    <ScrollBar forceMount />
    <ScrollAreaPrimitive.Corner />
  </ScrollAreaPrimitive.Root>;
}
function ScrollBar({className, orientation='vertical', ...props}: React.ComponentProps<typeof ScrollAreaPrimitive.ScrollAreaScrollbar>) {
  return <ScrollAreaPrimitive.ScrollAreaScrollbar
    data-slot="scroll-area-scrollbar"
    orientation={orientation}
    className={cn('flex touch-none select-none', orientation === 'vertical' ? 'h-full' : 'flex-col', className)}
    {...props}
  >
    <ScrollAreaPrimitive.ScrollAreaThumb data-slot="scroll-area-thumb" className="relative flex-1" />
  </ScrollAreaPrimitive.ScrollAreaScrollbar>;
}
export {ScrollArea,ScrollBar};
