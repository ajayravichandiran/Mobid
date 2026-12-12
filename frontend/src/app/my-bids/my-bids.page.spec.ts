import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MyBidsPage } from './my-bids.page';

describe('MyBidsPage', () => {
  let component: MyBidsPage;
  let fixture: ComponentFixture<MyBidsPage>;

  beforeEach(() => {
    fixture = TestBed.createComponent(MyBidsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
