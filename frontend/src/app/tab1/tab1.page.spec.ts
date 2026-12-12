import type { ComponentFixture } from '@angular/core/testing';
import { TestBed } from '@angular/core/testing';

import { Tab1Page } from './tab1.page';

describe('Tab1Page', () => {
  let component: Tab1Page;
  let fixture: ComponentFixture<Tab1Page>;

  beforeEach(async () => {
    fixture = TestBed.createComponent(Tab1Page);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('filters by category and resets pagination', () => {
    component.categories.set([{ id: 'test-category-id', name: 'Electronics' }]);
    component.page = 4;
    let requests = 0;
    component.loadAuctions = () => { requests += 1; };
    fixture.detectChanges();

    const buttons = fixture.nativeElement.querySelectorAll('.category-tile') as NodeListOf<HTMLButtonElement>;
    buttons[1].click();

    expect(component.selectedCategory).toBe('test-category-id');
    expect(component.selectedCategoryName).toBe('Electronics');
    expect(component.page).toBe(1);
    expect(requests).toBe(1);

    component.selectCategory('');
    expect(component.selectedCategory).toBe('');
    expect(requests).toBe(2);
  });
});
