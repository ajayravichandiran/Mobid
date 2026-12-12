import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuctionDetailsPage } from './auction-details.page';
import { provideRouter } from '@angular/router';
describe('AuctionDetailsPage', () => {
  let component: AuctionDetailsPage;
  let fixture: ComponentFixture<AuctionDetailsPage>;

  beforeEach(() => {
    TestBed.configureTestingModule({
    providers: [provideRouter([])]
  });

    fixture = TestBed.createComponent(AuctionDetailsPage);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
