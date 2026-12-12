import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SellerAuctionResultPage } from './seller-auction-result.page';
import { provideRouter } from '@angular/router';
describe('SellerAuctionResultPage', () => {
  let component: SellerAuctionResultPage;
  let fixture: ComponentFixture<SellerAuctionResultPage>;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideRouter([])],
    });

    fixture = TestBed.createComponent(SellerAuctionResultPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
